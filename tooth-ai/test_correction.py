"""Small deterministic regression tests. No patient data, model downloads or GPU needed."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import unittest
import numpy as np
from correction import instances, fuse, correct, INSTANCE, WEIGHTS, prepare


class TestCorrection(unittest.TestCase):
    def test_separation(self):
        volume = np.zeros((9,10,32),np.uint8)
        volume[2:6,3:8,1:21] = 2
        volume[3:5,4:7,2:6] = 1
        volume[3:5,4:7,15:20] = 1
        volume[3:5,4:7,23:29] = 2
        volume[0,0,0] = 1
        labels = instances(volume,10)
        self.assertEqual(set(np.unique(labels)), {0,1,2,3})
        self.assertNotEqual(labels[3,4,4],labels[3,4,17])
        self.assertFalse(labels[0,0,0])
        self.assertTrue((labels[2:6,3:8,1:21]>0).all())
        self.assertFalse(labels[:,:,21:23].any())

    def test_split_and_reject(self):
        regions = np.zeros((5,4,20),np.uint8)
        regions[3,:,1:18] = 1
        regions[0,0,0] = 2
        probs = np.zeros((np.count_nonzero(regions),33))
        for row,(z,y,x) in enumerate(np.argwhere(regions)):
            probs[row,0 if z==0 else 1 if x<9 else 9] = 1
        out,report = fuse(regions,probs,np.ones(3),1)
        self.assertEqual(report["ignored"],1)
        self.assertEqual(report["splits"],1)
        self.assertEqual(out[0,0,0],0)
        self.assertEqual([e["label"] for e in report["entries"]],[1,9])
        self.assertNotEqual(out[3,0,1],out[3,0,14])
        fallback = probs.copy()
        fallback[0,0],fallback[0,25] = .1,.9
        out,report = fuse(regions,probs,np.ones(3),1,fallback)
        self.assertTrue(report["entries"][-1]["rescued"])
        self.assertEqual(np.count_nonzero(out),np.count_nonzero(regions))

    def test_empty_and_duplicate(self):
        labels = np.zeros((9,4,20),np.uint8)
        labels[1,2,4], labels[1,2,12] = 1,2
        probs = np.zeros((2,33))
        probs[:,0] = 1
        result,report = fuse(labels,probs,np.ones(3),6,probs)
        self.assertFalse(result.any())
        self.assertFalse(report["entries"])
        probs[:,0],probs[:,1] = 0,1
        result,report = fuse(labels,probs,np.ones(3),6)
        self.assertTrue(all(e["override"] for e in report["entries"]))
        self.assertEqual(len({e["label"] for e in report["entries"]}),2)
        self.assertEqual(len(np.unique(result)),3)
        self.assertTrue(all(e["lower"] for e in report["entries"]))

    def test_weights_and_geometry(self):
        with np.load(WEIGHTS,allow_pickle=False) as sem, np.load(INSTANCE,allow_pickle=False) as inst:
            for key in sem.files:
                if "seg_layers" not in key:
                    self.assertEqual(sem[key].shape,inst[key].shape)
            self.assertEqual(inst["decoder.seg_layers.4.bias"].size,3)
        volume = np.zeros((11,21,31),np.float32)
        self.assertEqual(prepare(volume,(.4,.2,.2),True).shape,(21,21,31))
        with self.assertRaises(ValueError):
            correct(volume,(.4,.2,.2),np.nan,print)

    def test_gap_without_inventing_an_instance(self):
        regions = np.zeros((9,8,30),np.uint8)
        regions[6,2,2], regions[6,6,14], regions[6,6,22] = 1,2,3
        p = np.full((3,33),1e-6)
        p[0,3],p[1,1],p[2,9] = 1,1,1
        out,report = fuse(regions,p,np.ones(3),1)
        np.testing.assert_array_equal(out,regions)
        self.assertEqual([e["label"] for e in report["entries"]],[3,1,9])

    def test_branching_root_stays_with_one_crown(self):
        prediction = np.zeros((13,8,14),np.uint8)
        prediction[1:4,2:5,2:12] = 1
        prediction[4:10,2:5,2:5] = 1
        prediction[4:10,2:5,9:12] = 1
        labels = instances(prediction,minimum=10)
        self.assertEqual(labels.max(),1)
        self.assertEqual(labels[8,3,10],labels[8,3,3])
        self.assertEqual(labels[8,3,6],0)


if __name__=="__main__":
    unittest.main()
