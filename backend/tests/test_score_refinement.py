"""Exercise the constrained decoder without loading a model."""
import unittest
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "worker"))
from score_refinement import ctc_number, grade_prefix


class ScoreRefinementTests(unittest.TestCase):
    def test_decimal_recovery_uses_probability_for_the_separator(self):
        symbols = ["blank", "8", ",", "5", "I"]
        scores = np.array([
            [0.01, 0.97, 0.0, 0.0, 0.02],
            [0.02, 0.0, 0.34, 0.01, 0.63],
            [0.01, 0.0, 0.0, 0.98, 0.01],
        ])
        decoded, evidence = ctc_number(scores, symbols)
        self.assertEqual(decoded, "8.5")
        self.assertGreater(evidence, 0.7)
        self.assertTrue(grade_prefix("10.00"))
        self.assertFalse(grade_prefix("10.3"))
        self.assertFalse(grade_prefix("38"))

    def test_fixed_length_allows_repeated_digits_separated_by_blank(self):
        symbols = ["blank", "0", "1"]
        scores = np.array([
            [0.05, 0.94, 0.01],
            [0.95, 0.04, 0.01],
            [0.05, 0.94, 0.01],
            [0.02, 0.01, 0.97],
        ])
        self.assertEqual(ctc_number(scores, symbols, digits=3)[0], "001")


if __name__ == "__main__":
    unittest.main()
