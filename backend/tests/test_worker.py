import unittest
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from worker import grade,inspect,dependencies
class WorkerTests(unittest.TestCase):
    def test_grades(self):
        for raw,expected in [('7,50','7.5'),('0','0'),('10','10'),('9.125','9.125'),('0.452','0.452')]:self.assertEqual(grade(raw),expected)
        for raw in ['85','-1','8/5','10.1','']:self.assertIsNone(grade(raw))
    @unittest.skipUnless(dependencies()['opencv'],'OpenCV missing')
    def test_real_grid(self):
        result=inspect({'path':'data/BANGDIEM/form_1.1.jpg','outputDir':'storage/tests/worker-grid','identifierColumn':0,'columns':[{'key':'c7','sourceColumn':7},{'key':'c8','sourceColumn':8},{'key':'c9','sourceColumn':9}]})
        self.assertTrue(result['layout']['detected']);self.assertEqual(len(result['layout']['xLines']),10);self.assertGreater(len(result['layout']['yLines']),30)
        import numpy as np
        matrix=np.asarray(result['transform']);self.assertTrue(np.allclose(np.linalg.inv(matrix)@matrix,np.eye(3)))
if __name__=='__main__':unittest.main()
