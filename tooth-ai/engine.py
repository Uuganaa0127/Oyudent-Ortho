"""Shared ToothSeg network and the original semantic-only comparison mode."""
import itertools
import math
import os
from pathlib import Path
import numpy as np
from scipy import ndimage
import torch
from torch.nn import functional as F

WEIGHTS = Path(__file__).with_name("toothseg-semantic.npz")
SPACING = 0.3

def network(x, params):
    """Both checkpoint architectures share this encoder and decoder layout."""
    def convolution(group, x, stride=1, up=False):
        w = params[group + ".weight"]
        b = params[group + ".bias"]
        if up:
            return F.conv_transpose3d(x, w, b, stride=w.shape[2:])
        return F.conv3d(x, w, b, stride=stride, padding=w.shape[2] // 2)

    def block(group, x, stride):
        for j in range(2):
            key = group + ".convs." + str(j)
            x = convolution(key + ".conv", x, stride if j == 0 else 1)
            x = F.instance_norm(x, weight=params[key + ".norm.weight"],
                                bias=params[key + ".norm.bias"], eps=1e-5)
            F.leaky_relu_(x, .01)
        return x

    skips = []
    for i in range(6):
        stride = (1, 2, 2) if i == 5 else 2 if i else 1
        x = block("encoder.stages.%d.0" % i, x, stride)
        if i < 5:
            skips.append(x)
    for i in range(5):
        x = convolution("decoder.transpconvs.%d" % i, x, up=True)
        x = torch.cat((x, skips.pop()), dim=1)
        x = block("decoder.stages.%d" % i, x, 1)
    return convolution("decoder.seg_layers.4", x)


def prepare(array, spacing, instance=False):
    if (len(spacing) != 3 or not all(math.isfinite(v) and 0 < v <= 5 for v in spacing)
            or array.ndim != 3 or min(array.shape) < 2 or not np.isfinite(array).all()):
        raise ValueError("Invalid voxel geometry or data.")
    pitch = .2 if instance else SPACING
    shape = tuple(round((n - 1) * step / pitch) + 1 for n, step in zip(array.shape, spacing))
    if (math.prod(shape) > (163_000_000 if instance else 48_000_000)
            or max(shape) > (960 if instance else 640) or min(shape) < 10):
        raise ValueError("Invalid crop size. Review the arch, bite and voxel spacing.")
    # Retain both end points so the viewer can use the exact inverse mapping.
    normalized = np.clip(array, -58.305023384094184 if instance else -113.79613495, 4021.0)
    normalized -= 1907.0513121865397 if instance else 1921.5234230332373
    normalized /= 670.6687916924831 if instance else 686.8805465431079
    data = F.interpolate(torch.from_numpy(normalized)[None, None], size=shape,
                         mode="trilinear", align_corners=True)
    return data[0, 0].numpy()


def tiles(n, patch):
    count = int(math.ceil(max(n - patch, 0) / (patch * .65))) + 1
    return np.linspace(0, n - patch, count).round().astype(int)


def clean(prediction):
    # Keep the largest 26-connected component per class. Do not create
    # missing teeth from a numbering template.
    for label, box in enumerate(ndimage.find_objects(prediction, max_label=32), 1):
        if box is None:
            continue
        block = prediction[box]
        cc, count = ndimage.label(block == label, structure=np.ones((3, 3, 3)))
        if count:
            counts = np.bincount(cc.ravel())
            keep = 1 + counts[1:].argmax()
            if counts[keep] < 350:
                block[cc != 0] = 0
            else:
                block[(cc != 0) & (cc != keep)] = 0
    return prediction


@torch.inference_mode()
def predict(array, spacing, progress=lambda *a: None, cpu=False):
    torch.set_num_threads(max(1, min(8, (os.cpu_count() or 4) // 2)))
    device = "cuda" if torch.cuda.is_available() and not cpu else "cpu"
    # The viewer indexes X toward patient left and Y toward posterior.
    # Reverse both for the model and undo the rotation before returning labels.
    data = prepare(array, spacing)[:, ::-1, ::-1]
    if device == "cuda":
        free = torch.cuda.mem_get_info()[0] / (1024 ** 3)
        patch = (192, 224, 224) if free >= 8 else (160, 192, 192) if free >= 4.5 else (112, 128, 128)
    else:
        patch = (128, 160, 160)
    dtype = torch.float16 if device == "cuda" else torch.float32
    with np.load(WEIGHTS, allow_pickle=False) as store:
        params = {name: torch.as_tensor(store[name], device=device, dtype=dtype) for name in store.files}
    pads = []
    for n, size in zip(data.shape, patch):
        diff = max(0, size - n)
        pads.append((diff // 2, diff - diff // 2))
    padded = np.pad(data, pads)
    work = list(itertools.product(*(tiles(n, m) for n, m in zip(padded.shape, patch))))
    # Keep a running confidence-weighted winner to bound host memory.
    output = np.zeros(padded.shape, np.uint8)
    weights = np.zeros_like(padded)
    window = np.ones(patch, np.float32)
    for i, n in enumerate(patch):
        sh = [1, 1, 1]
        sh[i] = n
        window *= np.exp(-.5 * (np.linspace(-1, 1, n) / .48)**2).reshape(sh)
    for index, start in enumerate(work):
        progress(index + 1, len(work), device)
        loc = tuple(slice(s, s + n) for s, n in zip(start, patch))
        tile = torch.as_tensor(np.ascontiguousarray(padded[loc]), device=device)
        logits = network(tile.to(dtype)[None, None], params)[0]
        best, label = logits.max(dim=0)
        if not bool(torch.isfinite(best).all()):
            raise ValueError("Invalid network scores.")
        confidence = (best - logits.logsumexp(dim=0)).float().exp().cpu().numpy()
        weight = window * confidence
        mask = weight > weights[loc]
        weights[loc][mask] = weight[mask]
        output[loc][mask] = label.byte().cpu().numpy()[mask]
        del logits, best, label, tile
    result = output[tuple(slice(a, a + n) for (a, _), n in zip(pads, data.shape))].copy()
    return np.ascontiguousarray(clean(result)[:, ::-1, ::-1])
