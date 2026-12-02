"""Recover numeric OCR from the original cell pixels and OCR probabilities."""
import math
import re
from functools import lru_cache

import cv2
import numpy as np
from PIL import Image, ImageOps


DIGITS = "0123456789"
GRADE_ALPHABET = DIGITS + "."


@lru_cache(maxsize=2)
def small_number_reader(model_path, size="small"):
    from rapidocr import EngineType, ModelType, OCRVersion, RapidOCR

    return RapidOCR(params={
        "Rec.engine_type": EngineType.ONNXRUNTIME,
        "Rec.ocr_version": OCRVersion.PPOCRV6,
        "Rec.model_type": ModelType(size),
        "Rec.lang_type": "vi",
        "Rec.model_path": str(model_path),
        "EngineConfig.onnxruntime.intra_op_num_threads": 2,
        "EngineConfig.onnxruntime.inter_op_num_threads": 1,
    })


def grade_prefix(text):
    if len(text) <= 1:
        return not text or text in DIGITS
    if text.startswith("10"):
        return text == "10" or (text[2] == "." and len(text) <= 8 and set(text[3:]) <= {"0"})
    return text[1] == "." and len(text) <= 7 and all(char in DIGITS for char in text[2:])


def ctc_number(probabilities, symbols, digits=None, width=14):
    """Find a probable CTC path under the printed ID or grade syntax."""
    alphabet = DIGITS if digits else GRADE_ALPHABET
    channels = [probabilities[:, 0]]
    for char in alphabet:
        aliases = (".", ",", "．", "，", "。", "、") if char == "." else (char, chr(ord("０") + int(char)))
        indexes = [i for i, symbol in enumerate(symbols) if symbol in aliases]
        channels.append(
            probabilities[:, indexes].sum(axis=1) if indexes else np.zeros(len(probabilities))
        )
    log_probs = np.log(np.clip(np.asarray(channels).T, 1e-12, 1))
    greedy_log = float(np.log(np.clip(probabilities.max(axis=1), 1e-12, 1)).sum())
    states = {("", 0): 0.0}
    for emission in log_probs:
        preferred = np.argsort(emission[1:])[-5:] + 1
        choices = [0, *preferred]
        if not digits and len(alphabet) not in preferred:
            choices.append(len(alphabet))
        updated = {}
        for (prefix, previous), score in states.items():
            for index in choices:
                if index == 0 or previous == index:
                    candidate = prefix
                else:
                    candidate = prefix + alphabet[index - 1]
                    if digits and len(candidate) > digits:
                        continue
                    if not digits and not grade_prefix(candidate):
                        continue
                key = candidate, index
                probability = score + float(emission[index])
                if probability > updated.get(key, -math.inf):
                    updated[key] = probability
        states = dict(sorted(updated.items(), key=lambda item: -item[1])[:width])

    complete = [
        (text, score) for (text, _), score in states.items()
        if (len(text) == digits if digits else text and not text.endswith("."))
    ]
    if not complete:
        return "", 0.0
    text, score = max(complete, key=lambda item: item[1])
    relative = math.exp(min(0.0, (score - greedy_log) / max(2, len(text))))
    return text, relative


def source_pixels(filename):
    with Image.open(filename) as source:
        return cv2.cvtColor(np.asarray(ImageOps.exif_transpose(source).convert("RGB")), cv2.COLOR_RGB2BGR)


def crop_polygon(image, polygon):
    height, width = image.shape[:2]
    points = (np.asarray(polygon) * [width, height]).astype("float32")
    top, right, bottom, left = (
        np.linalg.norm(points[(i + 1) % 4] - points[i]) for i in range(4)
    )
    w, h = round(max(top, bottom)), round(max(right, left))
    if min(w, h) < 7:
        return None
    target = np.asarray([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], dtype="float32")
    transform = cv2.getPerspectiveTransform(points, target)
    crop = cv2.warpPerspective(image, transform, (w, h), borderValue=(255, 255, 255))
    return crop[2:-2, 2:-2]


def prep_cell(crop, tight=True, expanded=False):
    if crop is None or not crop.size:
        return None
    h, w = crop.shape[:2]
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    level = min(190, max(90, float(np.percentile(gray, 85)) - 30))
    count, labels, stats, _ = cv2.connectedComponentsWithStats((gray < level).astype("uint8"))
    clean = crop.copy()
    boxes = []
    for index in range(1, count):
        x, y, cw, ch, area = stats[index]
        edge = (x <= 1 and cw <= 3 and ch > h * .55) or (x + cw >= w - 1 and cw <= 3 and ch > h * .55)
        edge |= (y <= 1 or y + ch >= h - 1) and ch <= 3 and cw > w * .55
        if edge:
            clean[labels == index] = 255
        elif area >= 2:
            boxes.append((x, y, x + cw, y + ch, area))
    if not boxes or max(box[-1] for box in boxes) < 5:
        return None
    if tight:
        x0 = max(0, min(box[0] for box in boxes) - 2)
        y0 = max(0, min(box[1] for box in boxes) - 2)
        x1 = min(w, max(box[2] for box in boxes) + 2)
        y1 = min(h, max(box[3] for box in boxes) + 2)
        clean = clean[y0:y1, x0:x1]
    if expanded:
        clean = cv2.resize(clean, None, fx=1.25, fy=1, interpolation=cv2.INTER_CUBIC)
    padding = max(3, clean.shape[0] // 8)
    return cv2.copyMakeBorder(clean, padding, padding, padding, padding,
                             cv2.BORDER_CONSTANT, value=(255, 255, 255))


def read_numeric_cells(engine, images, digits=None, needs_constraint=None):
    if not images:
        return []
    decoder = engine._load_rec_model()
    symbols = decoder.postprocess_op.character
    found = []
    for first in range(0, len(images), 6):
        group = images[first:first + 6]
        ratio = min(10.0, max(3.0, *(item.shape[1] / max(1, item.shape[0]) for item in group)))
        ratio = math.ceil(ratio * 6) / 6
        batch = np.stack([decoder.resize_norm_img(item, ratio) for item in group])
        probabilities = decoder.session(batch)
        lines, _ = decoder.postprocess_op(probabilities, False)
        for probability, (raw, score) in zip(probabilities, lines):
            constrained, evidence = (ctc_number(probability, symbols, digits)
                                     if needs_constraint is None or needs_constraint(raw) else ("", 0.0))
            found.append((raw, float(score), constrained, evidence))
    return found


def refine_scan(scan, source, engine, grade, *, id_digits=None, score_alternatives=()):
    if not scan["rows"]:
        return scan
    image = source_pixels(source)
    rows = [[dict(cell) for cell in row] for row in scan["rows"]]
    positions = scan.get("rowPositions", list(range(len(rows))))
    alternatives = [
        (other["columns"], dict(zip(other.get("rowPositions", range(len(other["rows"]))), other["rows"])))
        for other in score_alternatives
    ]
    scores, identifiers = [], []
    for i, (position, row) in enumerate(zip(positions, rows)):
        for j, (column, cell) in enumerate(zip(scan["columns"], row)):
            role = column["role"]
            if role == "studentId" and id_digits:
                identifiers.append((i, j))
            elif role.startswith("score:") and grade(cell["raw"]) is None and not cell["blank"]:
                options = []
                for columns, other_rows in alternatives:
                    index = next((index for index, col in enumerate(columns) if col["role"] == role), -1)
                    other = other_rows.get(position)
                    if index < 0 or other is None:
                        continue
                    alternate = other[index]
                    if alternate["polygon"] == cell["polygon"] and grade(alternate["raw"]) is not None:
                        options.append(alternate)
                if options:
                    valid = max(options, key=lambda option: option["confidence"])
                    cell.update(raw=valid["raw"], confidence=valid["confidence"], blank=False)
                else:
                    scores.append((i, j))

    def process(positions, digits=None, tight=True):
        locations, images = [], []
        for i, j in positions:
            crop = prep_cell(crop_polygon(image, rows[i][j]["polygon"]),
                             tight=tight, expanded=bool(digits))
            if crop is not None:
                locations.append((i, j))
                images.append(crop)
        for (i, j), (raw, score, candidate, evidence) in zip(
            locations, read_numeric_cells(engine, images, digits)
        ):
            cell = rows[i][j]
            if digits:
                current = re.fullmatch(rf"[0-9]{{{digits}}}", cell["raw"].strip())
                direct = re.fullmatch(rf"[0-9]{{{digits}}}", raw.strip())
                if direct and (not current or score >= cell["confidence"] + .10):
                    cell.update(raw=raw, confidence=score, blank=False)
                elif not current and candidate and evidence >= .65:
                    cell.update(raw=candidate, confidence=min(.88, evidence), blank=False)
            elif grade(raw) is not None and score >= .55:
                cell.update(raw=raw, confidence=score, blank=False)
            elif candidate and evidence >= .54 and re.search(r"\d", raw + cell["raw"]):
                cell.update(raw=candidate, confidence=min(.88, evidence), blank=False)

    process(identifiers, id_digits)
    process(scores)
    # Keep the entire cell on the second view in case a faint decimal mark
    # was missed while finding the ink boundary.
    remaining = [(i, j) for i, j in scores if grade(rows[i][j]["raw"]) is None]
    process(remaining, tight=False)
    return {**scan, "rows": rows}
