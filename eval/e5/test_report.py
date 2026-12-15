from unittest import TestCase
from report import summarize


class Evaluation(TestCase):
    def test_empty(self):
        self.assertIn("尚无", summarize([]))

    def test_paired_only(self):
        rows = [
            {
                "participant": tag,
                "completed": done,
                "elapsed_seconds": seconds,
                "usual_minutes": usual,
            }
            for tag, done, seconds, usual in [
                ("P01", "yes", "90", "1"),
                ("P02", "no", "500", "50"),
                ("P03", "yes", "60", ""),
            ]
        ]
        result = summarize(rows)
        for part in ["2/3", "75.0 秒", "可配对 1 人", "-30.0 秒", "自述"]:
            self.assertIn(part, result)
        with self.assertRaises(ValueError):
            summarize(rows + rows)
