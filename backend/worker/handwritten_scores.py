"""Read uncertain score cells with independent local recognizers."""
from decimal import Decimal
import re
import unicodedata

from digit_reader import digit_grade
from score_refinement import crop_polygon, prep_cell, read_numeric_cells, source_pixels


def one_decimal(text, grade):
    cleaned = re.sub(r"\s+", "", unicodedata.normalize("NFKC", text))
    value = grade(cleaned)
    if value is not None and Decimal(value).as_tuple().exponent >= -1:
        return value, 1.0
    if re.fullmatch(r"[0-9][0-9]", cleaned):
        return grade(cleaned[0] + "." + cleaned[1]), .80
    if re.fullmatch(r"[0-9][1Iil|:;·][0-9]", cleaned):
        return grade(cleaned[0] + "." + cleaned[-1]), .68
    if re.fullmatch(r"[0-9][,.][1iIl][0-9]", cleaned):
        return grade(cleaned[0] + "." + cleaned[-1]), .60
    return None, 0.0


def read_handwritten_scores(scan, filename, grade, medium, digits, *, single_decimal=False, small=None):
    def normalized(raw):
        return grade(unicodedata.normalize("NFKC", raw))

    image = source_pixels(filename)
    rows = [[dict(cell) for cell in row] for row in scan["rows"]]
    cells, crops, segmented = [], [], []
    for row in rows:
        for cell, column in zip(row, scan["columns"]):
            if not column["role"].startswith("score:") or not cell.get("polygon"):
                continue
            crop = crop_polygon(image, cell["polygon"])
            prepared = prep_cell(crop)
            if prepared is None:
                continue
            digit = digit_grade(crop, digits)
            prior, digit_value = normalized(cell["raw"]), normalized(digit[0])
            valid_format = not single_decimal or one_decimal(cell["raw"], grade)[1] == 1
            if prior is not None and valid_format and (digit_value in (None, prior) or digit[1] < .84):
                continue
            cells.append(cell)
            crops.append(prepared)
            segmented.append(digit)

    seen = []
    for cell, digit, (raw, confidence, constrained, evidence) in zip(
        cells, segmented, read_numeric_cells(medium, crops, needs_constraint=lambda raw: normalized(raw) is None),
    ):
        old, digit_value, direct = normalized(cell["raw"]), normalized(digit[0]), normalized(raw)
        if direct is None and constrained and evidence >= .56 and re.search(r"\d", raw + cell["raw"]):
            raw, confidence, direct = constrained, min(.89, evidence), normalized(constrained)
        better = None
        if old is None:
            if digit_value is not None and digit[1] >= .86 and direct in (None, digit_value):
                better = digit
            elif direct is not None and confidence >= .62:
                better = raw, confidence
        elif digit_value is not None and digit_value == direct != old and digit[1] >= .84 and confidence >= .68:
            better = raw, confidence
        seen.append((raw, confidence))
        if better:
            cell.update(raw=unicodedata.normalize("NFKC", better[0]), confidence=better[1], blank=False)

    if single_decimal:
        disputed = [i for i, cell in enumerate(cells) if one_decimal(cell["raw"], grade)[1] != 1]
        second_read = (read_numeric_cells(small, [crops[i] for i in disputed], needs_constraint=lambda _: False)
                       if small else [None] * len(disputed))
        for i, alternate in zip(disputed, second_read):
            cell = cells[i]
            votes = {}
            readings = [(cell["raw"], cell["confidence"]), seen[i], segmented[i]]
            if alternate:
                readings.append(alternate[:2])
            for raw, confidence in readings:
                value, weight = one_decimal(raw, grade)
                if value is not None and confidence >= .47:
                    votes[value] = votes.get(value, 0.0) + weight * confidence
            ranked = sorted(votes, key=lambda value: -votes[value])
            if ranked and (len(ranked) == 1 or votes[ranked[0]] >= votes[ranked[1]] * 1.15):
                value = ranked[0]
                cell.update(raw=value, confidence=min(.88, votes[value]), blank=False)
    return {**scan, "rows": rows}
