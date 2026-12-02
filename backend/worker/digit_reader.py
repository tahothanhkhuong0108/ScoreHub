"""Read separated handwritten grades with a small independent digit model."""
import math
from functools import lru_cache

import cv2
import numpy as np
from onnxruntime import InferenceSession, SessionOptions

from score_refinement import prep_cell


@lru_cache(maxsize=1)
def digit_reader(path):
    options = SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    return InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])


def ink_components(crop):
    image = prep_cell(crop, tight=False)
    if image is None:
        return None, []
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    background = float(np.percentile(gray, 85))
    level, _ = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    level = min(level, background - 22)
    mask = (gray <= level).astype("uint8")
    r = image[:, :, 2].astype("float32")
    b = image[:, :, 0].astype("float32")
    g = image[:, :, 1].astype("float32")
    red = r - np.maximum(b, g)
    if np.count_nonzero(red > 28) > 12:
        mask = (red > 15).astype("uint8")
    _, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    usable = []
    for i, (x, y, w, h, area) in enumerate(stats[1:], start=1):
        if area < 2:
            continue
        if (w > mask.shape[1] * .7 and h < 5) or (h > mask.shape[0] * .7 and w < 4):
            mask[labels == i] = 0
            continue
        usable.append((x, y, x + w, y + h, area))
    return mask, usable


def merge_glyphs(boxes):
    glyphs = []
    for box in sorted(boxes):
        if glyphs and glyphs[-1][2] - box[0] >= .35 * min(glyphs[-1][2] - glyphs[-1][0], box[2] - box[0]):
            x0, y0, x1, y1, area = glyphs.pop()
            glyphs.append((x0, min(y0, box[1]), max(x1, box[2]), max(y1, box[3]), area + box[4]))
        else:
            glyphs.append(box)
    return glyphs


def classify(mask, box, model):
    x0, y0, x1, y1, _ = box
    glyph = mask[y0:y1, x0:x1] * 255
    h, w = glyph.shape
    if min(h, w) < 2:
        return "", 0.0
    scale = 20 / max(h, w)
    glyph = cv2.resize(glyph, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_LINEAR)
    h, w = glyph.shape
    tile = np.zeros((28, 28), dtype="float32")
    x, y = (28 - w) // 2, (28 - h) // 2
    tile[y:y + h, x:x + w] = glyph / 255
    moment = cv2.moments(tile)
    if moment["m00"]:
        translation = np.float32([[1, 0, 13.5 - moment["m10"] / moment["m00"]],
                                  [0, 1, 13.5 - moment["m01"] / moment["m00"]]])
        tile = cv2.warpAffine(tile, translation, (28, 28))
    result = model.run(None, {model.get_inputs()[0].name: tile[np.newaxis, np.newaxis]})[0].reshape(-1)
    probabilities = np.exp(result - result.max())
    probabilities /= probabilities.sum()
    digit = int(probabilities.argmax())
    return str(digit), float(probabilities[digit])


def digit_grade(crop, model):
    mask, boxes = ink_components(crop)
    if not boxes:
        return "", 0.0
    typical = max(box[3] - box[1] for box in boxes)
    area = max(box[-1] for box in boxes)
    marks = [box for box in boxes if box[3] - box[1] < typical * .56 and box[-1] < area * .32]
    glyphs = merge_glyphs(
        box for box in boxes if box not in marks and box[3] - box[1] >= typical * .47
    )
    if not 1 <= len(glyphs) <= 6:
        return "", 0.0
    characters, confidences = zip(*(classify(mask, box, model) for box in glyphs))
    if not all(characters):
        return "", 0.0
    probability = math.prod(confidences) ** (1 / len(confidences))
    number = "".join(characters)
    if len(characters) == 1:
        return number, probability
    first, second = glyphs[:2]
    centers = [(box[0] + box[2]) / 2 for box in (first, second)]
    visible_decimal = any(
        centers[0] < (box[0] + box[2]) / 2 < centers[1]
        and box[3] >= (first[1] + first[3]) / 2 for box in marks
    )
    if visible_decimal:
        return number[0] + "." + number[1:], probability
    if number == "10":
        return number, probability
    return "", 0.0
