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


@lru_cache(maxsize=2)
def server_rec_reader(model_path):
    from rapidocr import EngineType, ModelType, OCRVersion, RapidOCR

    return RapidOCR(params={
        "Rec.engine_type": EngineType.ONNXRUNTIME,
        "Rec.ocr_version": OCRVersion.PPOCRV5,
        "Rec.model_type": ModelType.SERVER,
        "Rec.lang_type": "ch",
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


_CHANNEL_INDEX_CACHE = {}


def _channel_indexes(symbols, digits=None):
    key = (id(symbols), bool(digits))
    cached = _CHANNEL_INDEX_CACHE.get(key)
    if cached is not None:
        return cached
    alphabet = DIGITS if digits else GRADE_ALPHABET
    idx_map = {}
    for i, sym in enumerate(symbols):
        idx_map.setdefault(sym, []).append(i)
    result = []
    for char in alphabet:
        aliases = (".", ",", "．", "，", "。", "、") if char == "." else (char, chr(ord("０") + int(char)))
        indexes = []
        for a in aliases:
            indexes.extend(idx_map.get(a, ()))
        result.append(indexes)
    _CHANNEL_INDEX_CACHE[key] = result
    return result


def ctc_number(probabilities, symbols, digits=None, width=14):
    """Find a probable CTC path under the printed ID or grade syntax."""
    alphabet = DIGITS if digits else GRADE_ALPHABET
    channels = [probabilities[:, 0]]
    for indexes in _channel_indexes(symbols, digits):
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


def _clean_cell_ink(crop, inset_frac_x=0.07, inset_frac_y=0.11):
    """Detect whether a cell has genuine interior handwritten/printed ink (returns clean_bgr, keep_mask, boxes) or None if blank.

    IMPORTANT: Never clips the top/bottom of tall handwritten digits — uses inner region ONLY for blank check,
    then erases only thin straight border lines along the outer 3px of the full crop!
    """
    if crop is None or not crop.size:
        return None
    h, w = crop.shape[:2]
    if h < 8 or w < 8:
        return None
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    bg = float(np.percentile(gray, 82))
    b_ch, g_ch, r_ch = cv2.split(crop)
    blue_ink = (b_ch.astype("int16") - r_ch.astype("int16") > 14) & (gray < min(225.0, bg - 12.0))
    red_ink = (
        (r_ch.astype("int16") - b_ch.astype("int16") > 16)
        & (r_ch.astype("int16") - g_ch.astype("int16") > 10)
        & (gray < min(230.0, bg - 10.0))
    )
    colored_ink = blue_ink | red_ink
    dark_level = min(172.0, max(70.0, bg - 32.0))
    dark_non_blue = ((gray < dark_level) & (~colored_ink)).astype("uint8")
    # Strip full-height vertical and full-width horizontal straight black table gridlines
    # (never touches blue/red handwritten ink, prevents blank cells with shifted borders from reading as "1"/"0")
    v_kern_len = max(12, int(round(h * 0.72)))
    h_kern_len = max(12, int(round(w * 0.72)))
    v_grid = cv2.morphologyEx(dark_non_blue, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, v_kern_len)))
    h_grid = cv2.morphologyEx(dark_non_blue, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (h_kern_len, 1)))
    grid_lines = cv2.dilate((v_grid | h_grid).astype("uint8"), np.ones((3, 3), dtype="uint8"), iterations=1)
    grid_lines = (grid_lines > 0) & (~colored_ink)
    mask = (((gray < dark_level) & (~grid_lines)) | colored_ink).astype("uint8")

    # 1. Strict interior blank check (prevents table borders / shadows on empty columns from triggering OCR)
    ix = min(max(4, int(round(w * inset_frac_x))), max(2, w // 5))
    iy = min(max(3, int(round(h * inset_frac_y))), max(2, h // 5))
    inner_mask = mask[iy:h - iy, ix:w - ix]
    if inner_mask.size == 0:
        return None
    ih, iw = inner_mask.shape[:2]
    cnt_i, _, st_i, _ = cv2.connectedComponentsWithStats(inner_mask)
    inner_area = 0
    max_inner_h = 0
    for k in range(1, cnt_i):
        _, _, cw, ch, area = st_i[k]
        if cw <= 4 and ch > ih * 0.65 and area < ch * 2.8:
            continue
        if ch <= 4 and cw > iw * 0.65 and area < cw * 2.8:
            continue
        if area >= 6:
            inner_area += int(area)
            if ch > max_inner_h:
                max_inner_h = int(ch)
    if inner_area < 34 or max_inner_h < max(7, int(ih * 0.24)):
        return None

    # 2. Erase detected straight gridlines and thin outer-3px border fragments on the full unclipped crop
    clean = crop.copy()
    bg_val = int(min(255, round(bg)))
    if np.any(grid_lines):
        clean[grid_lines] = bg_val
    cnt_f, lbl_f, st_f, _ = cv2.connectedComponentsWithStats(mask)
    keep_mask = np.zeros_like(mask)
    boxes = []
    for k in range(1, cnt_f):
        x, y, cw, ch, area = st_f[k]
        is_v = (x <= 3 or x + cw >= w - 3) and cw <= 5 and ch > h * 0.55
        is_h = (y <= 3 or y + ch >= h - 3) and ch <= 5 and cw > w * 0.50
        if is_v or is_h:
            clean[lbl_f == k] = bg_val
            continue
        if area >= 4:
            keep_mask[lbl_f == k] = 1
            boxes.append((int(x), int(y), int(x + cw), int(y + ch), int(area)))
    if not boxes:
        return None
    return clean, keep_mask, boxes


def enhance_handwritten_crop(crop):
    """Apply gentle sharpening ONLY if a crop is noticeably blurry (low Laplacian variance)."""
    if crop is None or not crop.size:
        return crop
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    if lap_var >= 140.0:
        return crop
    blur = cv2.GaussianBlur(crop, (0, 0), 1.0)
    return cv2.addWeighted(crop, 1.30, blur, -0.30, 0)


def prep_cell(crop, tight=True, expanded=False, enhance=False):
    cleaned = _clean_cell_ink(crop)
    if cleaned is None:
        return None
    clean, _, boxes = cleaned
    ih, iw = clean.shape[:2]
    if tight:
        x0 = max(0, min(box[0] for box in boxes) - 4)
        y0 = max(0, min(box[1] for box in boxes) - 4)
        x1 = min(iw, max(box[2] for box in boxes) + 4)
        y1 = min(ih, max(box[3] for box in boxes) + 4)
        clean = clean[y0:y1, x0:x1]
    if enhance:
        clean = enhance_handwritten_crop(clean)
    if expanded:
        clean = cv2.resize(clean, None, fx=1.25, fy=1, interpolation=cv2.INTER_CUBIC)
    pad_y = max(5, clean.shape[0] // 5)
    pad_x = max(7, clean.shape[0] // 4)
    return cv2.copyMakeBorder(clean, pad_y, pad_y, pad_x, pad_x,
                             cv2.BORDER_CONSTANT, value=(255, 255, 255))


def split_multi_score_crops(crop, enhance=False):
    """Split a single cell into 1 or more horizontally separated unclipped score crops (e.g. '5,0 5,5' -> ['5,0', '5,5'])."""
    cleaned = _clean_cell_ink(crop)
    if cleaned is None:
        return []
    clean, keep_mask, boxes = cleaned
    ih, iw = clean.shape[:2]
    x_min = min(b[0] for b in boxes)
    x_max = max(b[2] for b in boxes)
    y_min = min(b[1] for b in boxes)
    y_max = max(b[3] for b in boxes)
    ink_h = max(10, y_max - y_min)
    ink_w = max(1, x_max - x_min)

    col_proj = keep_mask[y_min:y_max, x_min:x_max].sum(axis=0)
    runs = []
    in_run = False
    start = 0
    for idx, val in enumerate(col_proj):
        if val > 0 and not in_run:
            start = idx
            in_run = True
        elif val == 0 and in_run:
            runs.append([start, idx])
            in_run = False
    if in_run:
        runs.append([start, len(col_proj)])

    gap_thresh = max(4, int(round(ink_h * 0.22)))
    merged = []
    for r in runs:
        if merged and (r[0] - merged[-1][1]) < gap_thresh:
            merged[-1][1] = r[1]
        else:
            merged.append(list(r))

    valid_groups = []
    for g0, g1 in merged:
        sub_mask = keep_mask[y_min:y_max, x_min + g0:x_min + g1]
        ys_nz = np.flatnonzero(sub_mask.sum(axis=1) > 0)
        if not len(ys_nz):
            continue
        gh = int(ys_nz[-1] - ys_nz[0] + 1)
        gw = int(g1 - g0)
        g_area = int(sub_mask.sum())
        if gh >= max(8, int(ink_h * 0.42)) and g_area >= 16:
            valid_groups.append((x_min + g0, x_min + g1, gw, gh))

    def _finalize(ax0, ax1):
        # Preserve FULL vertical cell height so tall digits (9, 8, 7) are NEVER sliced at top/bottom!
        cx0 = max(0, ax0 - 4)
        cx1 = min(iw, ax1 + 4)
        patch = clean[:, cx0:cx1]
        if enhance:
            patch = enhance_handwritten_crop(patch)
        pad_y = max(6, patch.shape[0] // 5)
        pad_x = max(8, patch.shape[0] // 4)
        return cv2.copyMakeBorder(patch, pad_y, pad_y, pad_x, pad_x, cv2.BORDER_CONSTANT, value=(255, 255, 255))

    if len(valid_groups) >= 2 and ink_w >= ink_h * 1.55:
        wide_groups = [g for g in valid_groups if g[2] >= max(10, int(ink_h * 0.42))]
        if len(wide_groups) >= 2:
            return [_finalize(g[0], g[1]) for g in wide_groups[:3]]

    if len(valid_groups) == 1:
        return [_finalize(valid_groups[0][0], valid_groups[0][1])]
    return [_finalize(x_min, x_max)]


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
