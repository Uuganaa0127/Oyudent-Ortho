"""Offline dual-branch ToothSeg adaptation. See NOTICE.md for provenance."""
import itertools
import json
import math
import os
import numpy as np
from scipy import ndimage
from engine import prepare, network, torch, WEIGHTS

INSTANCE = WEIGHTS.with_name("toothseg-instance.npz")
PAIRS = WEIGHTS.with_name("fdi_pair_distrs.json")


def windows(shape, patch, mirrored):
    steps = []
    for n, m in zip(shape, patch):
        count = 1 + math.ceil((n-m) / (m * (.5 if mirrored else .65)))
        steps.append(np.round(np.linspace(0, n-m, count)).astype(int))
    return list(itertools.product(*steps))


@torch.inference_mode()
def infer_grid(data, device, progress, mirrored=False, labels=None):
    """Blend tile logits. Store 33 channels only where there is an instance."""
    semantic = labels is not None
    if device == "cuda":
        # Release buffers from the previous network before sizing this pass.
        torch.cuda.empty_cache()
    free = torch.cuda.mem_get_info()[0] / 2**30 if device == "cuda" else 0
    patch = (192, 224, 224) if semantic else (192,)*3
    if free < 8:
        patch = (160, 192, 192) if free >= 4.5 else (112, 128, 128)
    dtype = torch.float16 if device == "cuda" else torch.float32
    with np.load(WEIGHTS if semantic else INSTANCE, allow_pickle=False) as store:
        params = {k:torch.as_tensor(store[k], device=device, dtype=dtype) for k in store.files}
    pads = []
    for n, m in zip(data.shape, patch):
        d = max(0, m-n)
        pads.append((d//2, d-d//2))
    padded = np.pad(data, pads)
    work = windows(padded.shape, patch, mirrored)
    window = np.ones(patch, np.float32)
    for i, n in enumerate(patch):
        dims = [1, 1, 1]
        dims[i] = n
        window *= np.exp(-.5*((np.arange(n)-n//2)/(n/8))**2).reshape(dims)
    np.maximum(window, 1e-7, out=window)
    if semantic:
        coords = np.column_stack(np.nonzero(labels)).astype(np.int32)
        coords += np.array(pads)[:,0].astype(np.int32)
        scores = np.zeros((len(coords), 33), np.float32)
        total = np.zeros(len(coords), np.float32)
    else:
        # Subtract the background logit to retain just two dense channels.
        scores = np.zeros((2, *padded.shape), np.float32)
    axes = (2, 3) if semantic else (2, 3, 4)
    flips = [()]
    if mirrored:
        for count in range(1,len(axes)+1):
            flips.extend(itertools.combinations(axes, count))
    for index, start in enumerate(work):
        loc = tuple(slice(s,s+n) for s,n in zip(start,patch))
        if semantic:
            selected = np.flatnonzero(np.all((coords >= start) & (coords < np.add(start,patch)), axis=1))
            if not selected.size:
                continue
            indices = tuple((coords[selected] - start).T)
            where = tuple(torch.as_tensor(i.copy(), device=device) for i in indices)
            weight = window[indices]
            total[selected] += weight
        tile = torch.as_tensor(np.ascontiguousarray(padded[loc]), device=device, dtype=dtype)[None,None]
        for j, flip in enumerate(flips):
            progress(index*len(flips)+j+1, len(work)*len(flips),
                     ("Identity" if semantic else "Borders") + " " + device)
            logits = network(tile.flip(flip) if flip else tile,params)
            if flip:
                logits = logits.flip(flip)
            values = logits[0]
            if semantic:
                picked = values[(slice(None),*where)].T.float().cpu().numpy()
                scores[selected] += picked * (weight[:,None]/len(flips))
            else:
                for k in (1,2):
                    delta = (values[k]-values[0]).float().cpu().numpy()
                    scores[(k-1,*loc)] += delta * window
            del values, logits
    if not np.isfinite(scores).all():
        raise ValueError("Nonfinite network scores")
    if semantic:
        if np.any(total <= 0):
            raise ValueError("Incomplete semantic coverage")
        scores /= total[:,None]
        scores -= scores.max(axis=1,keepdims=True)
        np.exp(scores,out=scores)
        scores /= scores.sum(axis=1,keepdims=True)
        return np.maximum(scores,1e-6,out=scores)
    region = tuple(slice(a,a+n) for (a,_),n in zip(pads,data.shape))
    core,border = scores[(slice(None),*region)]
    return np.where(core > border, core > 0, 2*(border > 0)).astype(np.uint8)


def instances(prediction, minimum=2000):
    """Separate core markers by six-neighbour propagation inside each connected mask."""
    components, count = ndimage.label(prediction > 0)
    sizes = np.bincount(components.ravel())
    result = np.zeros(prediction.shape, np.uint16)
    offset = 0
    footprint = ndimage.generate_binary_structure(3,1)
    for n, box in enumerate(ndimage.find_objects(components),1):
        if sizes[n] < minimum:
            continue
        mask = components[box] == n
        markers, count = ndimage.label(mask & (prediction[box] == 1))
        keep = np.flatnonzero(np.bincount(markers.ravel())[1:] > minimum)+1
        if offset + max(1,len(keep)) > 128:
            raise ValueError("Excessive number of components")
        if len(keep) <= 1:
            offset += 1
            result[box][mask] = offset
            continue
        lookup = np.zeros(count+1,np.uint16)
        lookup[keep] = np.arange(offset+1,offset+1+len(keep))
        out = lookup[markers]
        # Expand one voxel at a time. Never cross background or overwrite a core.
        while True:
            unfilled = mask & (out == 0)
            if not unfilled.any():
                break
            neighbors = ndimage.maximum_filter(out,footprint=footprint,mode="constant")
            out[unfilled] = neighbors[unfilled]
        result[box][mask] = out[mask]
        offset += len(keep)
    return result

def mincost(points, probs, lower, prior, ordered=False):
    """ToothSeg sequence and minimum-cost assignment using XY pair distributions."""
    first = 16 if lower else 0
    sub = slice(first, first+16)
    mean = np.asarray(prior["means"])[sub, sub, :2]
    cov = np.asarray(prior["covs"])[sub, sub, :2, :2]
    precision = np.linalg.inv(cov)
    penalty = .5*np.linalg.slogdet(cov)[1]
    order = [int(points[:,1].argmin())]
    remaining = np.ones(len(points),bool)
    while len(order) < len(points):
        remaining[order[-1]] = False
        distances = np.linalg.norm(points-points[order[-1]],axis=1)
        order.append(int(np.where(remaining,distances,np.inf).argmin()))
    unary = -4*np.log(np.maximum(probs[:,first+1:first+17],1e-6))
    rank = np.r_[np.arange(7,-1,-1),np.arange(8,16)]
    if lower:
        rank = np.roll(rank,8)
    if points[order[0],0]>points[order[-1],0]:
        rank = 15-rank
    cost = unary[order[0]]
    links = []
    for a,b in zip(order,order[1:]):
        residual = points[b,:2]-points[a,:2]-mean
        transition = penalty + .5*np.einsum("...i,...ij,...j->...",residual,precision,residual)
        if ordered:
            transition[rank[:,None]>=rank[None,:]] = np.inf
        via = cost[:,None] + transition
        links.append(via.argmin(axis=0))
        cost = via.min(axis=0) + unary[b]
    path = np.zeros(len(points),int)
    path[order[-1]] = cost.argmin()
    for i in range(len(links)-1,-1,-1):
        path[order[i]] = links[i][path[order[i+1]]]
    return path+first+1


def fuse(labels, probabilities, pitch, bite, second=None):
    """Masks retain independent identifiers even if numbering assigns duplicates."""
    prior = json.loads(PAIRS.read_text())
    voxels = np.column_stack(np.nonzero(labels)).astype(np.int32)
    owners = labels[tuple(voxels.T)]
    output = np.zeros(labels.shape,np.uint8)
    centers, scores, entries = [], [], []
    skipped = splits = 0
    for owner in np.unique(owners):
        take = owners == owner
        points, p = voxels[take], probabilities[take]
        winners = np.argmax(p,axis=1)
        candidates = [k for k in range(1,33) if p[:,k].mean() >= .10
                      and (winners==k).any() and p[winners==k,k].mean() >= .95]
        groups = p[:,candidates].argmax(axis=1) if len(candidates)>1 else np.zeros(len(p),int)
        splits += int(len(candidates)>1)
        for group in np.unique(groups):
            mask = groups==group
            dist = p[mask].mean(axis=0,dtype=np.float64)
            rescued = False
            # Only reconsider an actual border/core mask. A numbering gap
            # alone never adds a tooth. Require independent tile evidence.
            if dist[0]>=.95 and second is not None:
                alternate = second[take][mask].mean(axis=0,dtype=np.float64)
                if alternate[0]<.8:
                    dist = alternate
                    rescued = True
            if dist[0]>=.95:
                skipped += 1
                continue
            if len(entries)>=128:
                raise ValueError("Too many predicted regions")
            xyz = points[mask]
            centroid = xyz.mean(axis=0)[::-1]*pitch[::-1]
            lower = bool(dist[17:].sum()>dist[1:17].sum())
            # Use the editable bite only when both centroid and most of the
            # segmented mass clearly lie on one side. Flag every override.
            below = np.mean(xyz[:,0]*pitch[0] < bite)
            override = abs(centroid[2]-bite)>2 and (below>.8 or below<.2) and (below>.8)!=lower
            if override:
                lower = not lower
            entries.append(dict(raw=int(dist.argmax()), lower=lower, override=bool(override), rescued=rescued,
                                split=bool(len(candidates)>1)))
            centers.append(centroid)
            scores.append(dist)
            output[tuple(xyz.T)] = len(entries)
    for lower in (False,True):
        indices = [i for i,e in enumerate(entries) if e["lower"]==lower]
        if not indices:
            continue
        ids = mincost(np.asarray(centers)[indices], np.asarray(scores)[indices],lower,prior)
        original = ids
        # A repeated FDI class must never join two different teeth. Offer
        # distinct ordered alternatives only for a traversable arch of <=16.
        if len(set(ids))<len(ids)<=16:
            ids = mincost(np.asarray(centers)[indices], np.asarray(scores)[indices],lower,prior,True)
        for i,k,old in zip(indices,ids,original):
            entries[i].update(label=int(k), duplicate=bool(np.sum(ids==k)>1),
                              revised=bool(old!=k), weak=bool(scores[i][k]<.5))
    return output, dict(entries=entries, ignored=skipped, splits=splits)


def correct(array, spacing, bite, progress, cpu=False, mirrored=False):
    if len(spacing)!=3 or not math.isfinite(bite) or not 0<=bite<=(array.shape[0]-1)*spacing[0]:
        raise ValueError("Bite outside crop")
    torch.set_num_threads(max(1,min(8,(os.cpu_count() or 4)//2)))
    device = "cuda" if torch.cuda.is_available() and not cpu else "cpu"
    # Networks use X toward right, Y toward anterior. Pair statistics
    # use X toward left and Y toward anterior. The viewer is LPS.
    identity = prepare(array,spacing)[:,::-1,::-1]
    borders = infer_grid(prepare(array,spacing,True)[:,::-1,::-1],device,progress,mirrored)
    progress(1,1,"Separating cores")
    high = instances(borders)
    del borders
    mapping = [np.linspace(0,n-1,m).round().astype(int) for n,m in zip(high.shape,identity.shape)]
    labels = high[np.ix_(*mapping)]
    del high
    if not labels.any():
        raise LookupError("No cores")
    if np.count_nonzero(labels)>5_000_000:
        raise ValueError("Excessive foreground")
    probabilities = infer_grid(identity,device,progress,mirrored,labels)
    progress(1,1,"Correcting labels")
    # Keep sparse probabilities in the same order as the X-reversed instances.
    flat = np.flatnonzero(labels)
    width = labels.shape[2]
    reorder = np.argsort(flat+width-1-2*(flat%width))
    pitch = (np.asarray(array.shape)-1)*spacing/(np.asarray(labels.shape)-1)
    result, report = fuse(labels[:,:,::-1],probabilities[reorder],pitch,bite)
    if mirrored and report["ignored"]:
        second = infer_grid(identity,device,progress,False,labels)
        result, report = fuse(labels[:,:,::-1],probabilities[reorder],pitch,bite,second[reorder])
    if not report["entries"]:
        raise LookupError("All background")
    return np.ascontiguousarray(result[:,::-1,:]), report
