"""Persistent, reference-blind OCR worker. Only images and layout cross this boundary."""
import sys
import os
import json
import time
import re
import importlib.util
from pathlib import Path
from decimal import Decimal, InvalidOperation
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')

os.environ.setdefault('OMP_NUM_THREADS', '2')
os.environ.setdefault('OPENBLAS_NUM_THREADS', '2')
MODEL_DIR = Path(os.environ.get('SCOREHUB_MODELS', str(Path(__file__).resolve().parents[1] / 'storage/models')))
ENGINE = None

def grade(text):
    import unicodedata
    raw = str(text).strip()
    if not raw:
        return None
    folded = re.sub(r'[^a-z0-9.,]', '', unicodedata.normalize('NFD', raw.casefold()).replace('đ', 'd'))
    if folded in ('d', 'dat'):
        return 'Đ'
    if folded in ('cd', 'chuadat'):
        return 'CĐ'
    cleaned = raw.replace(' ', '').replace(',', '.').rstrip('+-')
    if not re.fullmatch(r'\d+(?:\.\d{1,3})?', cleaned):
        return None
    try:
        value = Decimal(cleaned)
        if 0 <= value <= 10:
            return format(value.normalize(), 'f')
    except InvalidOperation:
        pass
    return None

def refine_handwritten_report(scan, filename, score_decimals=None, small=None):
    from score_refinement import small_number_reader, server_rec_reader
    models = Path(__file__).resolve().parents[2] / 'AI/models'
    medium = MODEL_DIR / 'PP-OCRv6_rec_medium.onnx'
    digits = MODEL_DIR / 'mnist-12.onnx'
    server = MODEL_DIR / 'ch_PP-OCRv5_rec_server.onnx'
    trocr_dir = MODEL_DIR / 'trocr-small'
    if not medium.is_file():
        medium = models / medium.name
    if not digits.is_file():
        digits = models / digits.name
    if not server.is_file():
        server = models / server.name
    if not (trocr_dir / 'encoder_model_quantized.onnx').is_file():
        trocr_dir = models / 'trocr-small'
    if not medium.is_file() or not digits.is_file():
        return scan
    from digit_reader import digit_reader
    from handwritten_scores import read_handwritten_scores
    return read_handwritten_scores(
        scan, filename, grade, small_number_reader(medium, 'medium'),
        digit_reader(digits), single_decimal=score_decimals == 1, small=small,
        en_engine=engine(),
    )


def dependencies():
    return {name: importlib.util.find_spec(module) is not None for name, module in [('opencv', 'cv2'), ('rapidocr', 'rapidocr'), ('onnxruntime', 'onnxruntime'), ('pdf', 'pypdfium2')]}

def engine():
    global ENGINE
    if ENGINE is not None:
        return ENGINE
    if not all(dependencies()[key] for key in ['opencv', 'rapidocr', 'onnxruntime']):
        raise RuntimeError('Chưa cài OCR local. Chạy npm run ocr:setup trong thư mục ScoreHub.')
    from rapidocr import RapidOCR, EngineType, ModelType, OCRVersion
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    # An explicit version prevents newer library defaults from silently changing the benchmark.
    params = {'Det.engine_type': EngineType.ONNXRUNTIME, 'Rec.engine_type': EngineType.ONNXRUNTIME,
              'Cls.engine_type': EngineType.ONNXRUNTIME, 'Det.ocr_version': OCRVersion.PPOCRV5,
              'Rec.ocr_version': OCRVersion.PPOCRV5, 'Det.model_type': ModelType.MOBILE,
              'Rec.model_type': ModelType.MOBILE, 'Rec.lang_type': 'en',
              'Global.model_root_dir': str(MODEL_DIR), 'EngineConfig.onnxruntime.intra_op_num_threads': 2,
              'EngineConfig.onnxruntime.inter_op_num_threads': 1}
    ENGINE = RapidOCR(params=params)
    return ENGINE

def recognize(crop, numeric=False):
    import cv2
    if crop is None or crop.size == 0 or crop.shape[0] < 4 or crop.shape[1] < 4:
        return '', 0.0
    # Keep the untouched crop as evidence; white padding protects decimal punctuation from borders.
    bordered = cv2.copyMakeBorder(crop, 5, 5, 5, 5, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    try:
        output = engine()(bordered, use_det=False, use_cls=False, use_rec=True)
    except Exception:
        return '', 0.0
    texts = list(getattr(output, 'txts', None) or [])
    scores = list(getattr(output, 'scores', None) or [])
    text,confidence=' '.join(texts),min([float(s) for s in scores],default=0.0)
    if numeric and (grade(text) is None or confidence<.9):
        enlarged=cv2.resize(crop,None,fx=3,fy=3,interpolation=cv2.INTER_CUBIC)
        alternative,other_confidence=recognize(enlarged)
        if grade(alternative) is not None and (grade(text) is None or other_confidence>confidence):
            if grade(text) is not None and grade(text)!=grade(alternative):
                other_confidence=min(other_confidence,.89)
            return alternative,other_confidence
        if grade(text) is not None and grade(alternative) is not None and grade(text)!=grade(alternative):
            confidence=min(confidence,.89)
    return text,confidence

def detect_page_text(image):
    import numpy as np
    if image is None or image.size == 0:
        return []
    try:
        output = engine()(image, use_det=True, use_cls=True, use_rec=True)
    except Exception:
        return []
    boxes = getattr(output, 'boxes', None)
    txts = getattr(output, 'txts', None)
    scores = getattr(output, 'scores', None)
    if boxes is None or txts is None or scores is None:
        return []
    items = []
    for box, txt, score in zip(list(boxes), list(txts), list(scores)):
        pts = np.asarray(box, dtype='float32')
        if pts.shape == (4, 2) and str(txt).strip():
            items.append((pts, str(txt).strip(), float(score)))
    return items

def order_corners(points):
    import numpy as np
    points = np.asarray(points, dtype='float32').reshape(4, 2)
    sums = points.sum(axis=1)
    diffs = np.diff(points, axis=1).ravel()
    return np.array([points[sums.argmin()], points[diffs.argmin()], points[sums.argmax()], points[diffs.argmax()]], dtype='float32')

def preprocess(filename, rotation=0):
    import cv2
    import numpy as np
    from PIL import Image, ImageOps
    with Image.open(filename) as source:
        image = cv2.cvtColor(np.asarray(ImageOps.exif_transpose(source).convert('RGB')), cv2.COLOR_RGB2BGR)
    height, width = image.shape[:2]
    transform = np.eye(3, dtype='float32')
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    warped = False

    def try_warp_corners(corners):
        nonlocal image, transform, warped
        a, b, c, d = corners
        w = int(max(np.linalg.norm(b-a), np.linalg.norm(c-d)))
        h = int(max(np.linalg.norm(d-a), np.linalg.norm(c-b)))
        if min(w, h) < 100:
            return False
        target = np.array([[0,0],[w-1,0],[w-1,h-1],[0,h-1]], dtype='float32')
        transform = cv2.getPerspectiveTransform(corners, target)
        image = cv2.warpPerspective(image, transform, (w,h), borderValue=(255,255,255))
        warped = True
        return True

    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 50, 150)
    edges_d = cv2.dilate(edges, cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3)))
    contours, _ = cv2.findContours(edges_d, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    # Prefer the inner black table border (15%-88% area) over outer paper edges on dark backgrounds.
    table_quads = []
    for contour in sorted(contours, key=cv2.contourArea, reverse=True)[:25]:
        area = cv2.contourArea(contour)
        ratio = area / float(width * height)
        if not (0.15 <= ratio <= 0.88):
            continue
        approx = cv2.approxPolyDP(contour, .02 * cv2.arcLength(contour, True), True)
        if len(approx) != 4:
            continue
        table_quads.append((ratio, order_corners(approx)))
    # Prefer smaller inner table border if both paper (>0.65) and inner table (0.18-0.65) exist
    table_quads.sort(key=lambda item: (0 if 0.18 <= item[0] <= 0.65 else 1, -item[0]))
    for _, quad in table_quads:
        if try_warp_corners(quad):
            break

    # Fallback: locate the black table grid directly via horizontal+vertical line union (handles short page-2 tables on dark countertops)
    if not warped:
        mask = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 12)
        h_l = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(25, width // 40), 1)))
        v_l = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(25, height // 40))))
        grid = cv2.dilate(cv2.bitwise_or(h_l, v_l), cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)))
        g_contours, _ = cv2.findContours(grid, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for contour in sorted(g_contours, key=cv2.contourArea, reverse=True)[:5]:
            area = cv2.contourArea(contour)
            if not (width * height * .08 <= area <= width * height * .92):
                continue
            hull = cv2.convexHull(contour)
            peri = cv2.arcLength(hull, True)
            quad = None
            for eps in (.015, .02, .03, .04, .05):
                approx = cv2.approxPolyDP(hull, eps * peri, True)
                if len(approx) == 4:
                    quad = order_corners(approx)
                    break
            if quad is None:
                box = cv2.boxPoints(cv2.minAreaRect(hull))
                quad = order_corners(box)
            if try_warp_corners(quad):
                break

    # Fine deskew (+-5 deg via Canny, or up to +-35 deg via adaptive Hough) so tilted camera shots align cleanly
    h_cur, w_cur = image.shape[:2]
    g2 = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    e2 = cv2.Canny(cv2.GaussianBlur(g2, (3, 3), 0), 50, 150)
    lines = cv2.HoughLinesP(e2, 1, np.pi / 360, threshold=120, minLineLength=max(80, int(w_cur * .22)), maxLineGap=15)
    deskewed = False
    if lines is not None:
        angles = []
        for x1, y1, x2, y2 in lines[:, 0]:
            dx, dy = x2 - x1, y2 - y1
            if abs(dx) > abs(dy) * 4:
                ang = float(np.degrees(np.arctan2(dy, dx)))
                if -5.0 <= ang <= 5.0:
                    angles.append(ang)
        if len(angles) >= 3:
            med = float(np.median(angles))
            if 0.15 <= abs(med) <= 5.0:
                M = cv2.getRotationMatrix2D((w_cur / 2.0, h_cur / 2.0), med, 1.0)
                M3 = np.vstack([M, [0.0, 0.0, 1.0]]).astype('float32')
                image = cv2.warpAffine(image, M, (w_cur, h_cur), borderValue=(255, 255, 255))
                transform = M3 @ transform
                deskewed = True
    if not deskewed:
        amask = cv2.adaptiveThreshold(g2, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 5)
        alines = cv2.HoughLinesP(amask, 1, np.pi / 180, threshold=110, minLineLength=max(80, int(w_cur * .18)), maxLineGap=20)
        if alines is not None:
            weighted = []
            for x1, y1, x2, y2 in alines[:, 0]:
                dx, dy = x2 - x1, y2 - y1
                length = float(np.hypot(dx, dy))
                ang = float(np.degrees(np.arctan2(dy, dx)))
                if -35.0 <= ang <= 35.0 and length >= max(80, w_cur * .18):
                    weighted.append((ang, length))
            if len(weighted) >= 3:
                best_a = max(weighted, key=lambda x: sum(l for a, l in weighted if abs(a - x[0]) <= 2.5))[0]
                cluster = [a for a, _ in weighted if abs(a - best_a) <= 2.5]
                if len(cluster) >= 3:
                    med = float(np.median(cluster))
                    if 0.4 <= abs(med) <= 35.0:
                        M = cv2.getRotationMatrix2D((w_cur / 2.0, h_cur / 2.0), med, 1.0)
                        if abs(med) > 5.0:
                            cos_a, sin_a = abs(M[0, 0]), abs(M[0, 1])
                            nw = int(round(h_cur * sin_a + w_cur * cos_a))
                            nh = int(round(h_cur * cos_a + w_cur * sin_a))
                            M[0, 2] += (nw - w_cur) / 2.0
                            M[1, 2] += (nh - h_cur) / 2.0
                        else:
                            nw, nh = w_cur, h_cur
                        M3 = np.vstack([M, [0.0, 0.0, 1.0]]).astype('float32')
                        image = cv2.warpAffine(image, M, (nw, nh), flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255))
                        transform = M3 @ transform

    h, w = image.shape[:2]
    angle = int(rotation) % 360
    if angle == 90:
        image = cv2.rotate(image, cv2.ROTATE_90_CLOCKWISE)
        transform = np.array([[0,-1,h-1],[1,0,0],[0,0,1]], dtype='float32') @ transform
    elif angle == 180:
        image = cv2.rotate(image, cv2.ROTATE_180)
        transform = np.array([[-1,0,w-1],[0,-1,h-1],[0,0,1]], dtype='float32') @ transform
    elif angle == 270:
        image = cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE)
        transform = np.array([[0,1,0],[-1,0,w-1],[0,0,1]], dtype='float32') @ transform
    return image, transform, width, height

def line_centers(values, minimum):
    import numpy as np
    indices = np.flatnonzero(values > minimum)
    if not len(indices):
        return []
    groups = np.split(indices, np.where(np.diff(indices) > 3)[0] + 1)
    return [int(g.mean()) for g in groups if len(g)]

def detect_grid(image, identifier_column=0, expected_columns=None):
    import cv2
    import numpy as np
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    mask = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 12)
    h, w = gray.shape
    horizontal = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(20,w//25),1)))
    ys = line_centers(np.count_nonzero(horizontal, axis=1), max(20,w*.18))
    v_span = (max(ys) - min(ys)) if len(ys) >= 2 else h
    v_kern = max(15, min(h // 25, max(15, v_span // 3)))
    vertical = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, v_kern)))
    if len(ys) >= 2:
        y0, y1 = min(ys), max(ys)
        xs = line_centers(np.count_nonzero(vertical[y0:y1+1, :], axis=0), max(15, (y1 - y0) * .35))
    else:
        xs = line_centers(np.count_nonzero(vertical, axis=0), max(20, h * .15))
    # Remove isolated paper edges using actual horizontal/vertical intersections.
    if xs and ys:
        x0,x1=min(xs),max(xs)
        ys = line_centers(np.count_nonzero(horizontal[:,x0:x1+1],axis=1), max(20,(x1-x0)*.35))
        if ys:
            y0,y1=min(ys),max(ys)
            xs = line_centers(np.count_nonzero(vertical[y0:y1+1,:],axis=0), max(15,(y1-y0)*.35))
    # Faint scanned grids need a lower adaptive threshold. Infer row boundaries from
    # printed identifiers only when the horizontal rules have faded; no roster is used.
    if len(xs)<3 or (expected_columns and abs(len(xs)-1-expected_columns)>1):
        faint=cv2.adaptiveThreshold(gray,255,cv2.ADAPTIVE_THRESH_GAUSSIAN_C,cv2.THRESH_BINARY_INV,31,1)
        v=cv2.morphologyEx(faint,cv2.MORPH_OPEN,cv2.getStructuringElement(cv2.MORPH_RECT,(1,max(15,h//35))))
        candidates=line_centers(np.count_nonzero(v,axis=0),max(20,h*.1))
        candidates=[x for x in candidates if w*.01<x<w*.99]
        if len(candidates)>=3:
            xs=candidates
            horizontal=cv2.morphologyEx(faint,cv2.MORPH_OPEN,cv2.getStructuringElement(cv2.MORPH_RECT,(max(15,w//35),1)))
            ys=line_centers(np.count_nonzero(horizontal[:,xs[0]:xs[-1]],axis=1),max(20,(xs[-1]-xs[0])*.3))
            ys=[y for y in ys if h*.01<y<h*.99]
    if len(xs)>identifier_column+1:
        region=gray[:,xs[identifier_column]+3:xs[identifier_column+1]-3]
        if region.size:
            cutoff,_=cv2.threshold(region,0,255,cv2.THRESH_BINARY+cv2.THRESH_OTSU)
            projection=np.count_nonzero(region<min(180,cutoff),axis=1)
            indices=np.flatnonzero(projection>max(2,region.shape[1]*.045))
            groups=np.split(indices,np.where(np.diff(indices)>3)[0]+1) if len(indices) else []
            centers=[float(g.mean()) for g in groups if len(g)>=5 and g[-1]-g[0]<80 and h*.01<float(g.mean())<h*.99]
            if len(centers)>max(4,len(ys)*1.3):
                gaps=np.diff(centers); step=float(np.median(gaps))
                if step>8 and np.std(gaps)/step<.2:
                    ys=[max(0,int(centers[0]-step/2))]+[int((a+b)/2) for a,b in zip(centers,centers[1:])]+[min(h-1,int(centers[-1]+step/2))]
    return xs, ys

def inspect(payload):
    import cv2
    import numpy as np
    columns = payload.get('columns', [])
    expected = int(payload.get('expectedColumns') or max([int(c.get('sourceColumn',0)) for c in columns] + [len(columns)+2]))
    rotation = payload.get('rotation')
    choices = []
    for angle in ([int(rotation)] if rotation is not None else [0,90]):
        image, transform, width, height = preprocess(payload['path'], angle)
        xs,ys=detect_grid(image,int(payload.get('identifierColumn',0)),expected)
        rank = abs((len(xs)-1)-expected) + (20 if len(ys)<3 else 0)
        choices.append((rank,angle,image,transform,width,height,xs,ys))
    _,angle,image,transform,width,height,xs,ys=min(choices,key=lambda x:x[0])
    if len(xs)<3 or len(ys)<2:
        h,w=image.shape[:2]
        xs=[int(w*(.04+.92*i/expected)) for i in range(expected+1)]
        ys=[int(h*.04),int(h*.96)]
        detected=False
    else:
        detected=True
    configured=payload.get('layout')
    if configured:
        xs=configured.get('xLines',xs); ys=configured.get('yLines',ys)
    out=Path(payload['outputDir']); out.mkdir(parents=True,exist_ok=True)
    processed=out/'processed.png'; cv2.imwrite(str(processed),image)
    layout={'xLines':xs,'yLines':ys,'rotation':angle,'headerRows':0,
            'idColumn':int(payload.get('identifierColumn',0)),
            'scoreColumns':[{'key':col['key'],'index':min(len(xs)-2, int(col.get('sourceColumn',len(xs)-len(columns)+i))-1)} for i,col in enumerate(columns)],
            'detected':detected,'width':int(image.shape[1]),'height':int(image.shape[0])}
    if configured:
        layout.update({k:configured[k] for k in ['headerRows','idColumn','scoreColumns'] if k in configured})
    return {'layout':layout,'processedPath':str(processed),'transform':transform.tolist(),'originalWidth':width,'originalHeight':height}

def run_ocr(payload):
    import cv2
    import numpy as np
    engine()
    configured=payload.get('layout')
    if configured:
        payload={**payload,'rotation':configured.get('rotation',0)}
    metadata=inspect(payload)
    layout=metadata['layout']
    if not layout['detected'] and not configured:
        raise RuntimeError('Chưa xác định được lưới bảng. Mở Căn chỉnh bảng để đặt hàng và cột rồi chạy lại.')
    image=cv2.imread(metadata['processedPath'])
    transform=np.array(metadata['transform'])
    inverse=np.linalg.inv(transform)
    xs,ys=layout['xLines'],layout['yLines']
    out=Path(payload['outputDir'])
    rows=[]
    for row_index in range(int(layout.get('headerRows',0)),len(ys)-1):
        y0,y1=int(ys[row_index]),int(ys[row_index+1])
        idcol=int(layout.get('idColumn',0))
        if idcol<0 or idcol>=len(xs)-1 or y1-y0<5:
            continue
        x0,x1=int(xs[idcol]),int(xs[idcol+1])
        text,confidence=recognize(image[y0+2:y1-2,x0+2:x1-2])
        identifier=re.sub(r'\s+','',text).upper()
        if (not re.search(r'\d',identifier) or len(identifier)<4) and row_index not in payload.get('forceRows',[]):
            continue
        row_crop=image[max(0,y0-2):min(image.shape[0],y1+2),max(0,int(xs[0])-2):min(image.shape[1],int(xs[-1])+2)]
        row_file=out/f'row-{row_index}-full.png'
        cv2.imwrite(str(row_file),row_crop)
        cells=[]
        for column in layout['scoreColumns']:
            index=int(column['index'])
            if index<0 or index>=len(xs)-1:
                continue
            left,right=int(xs[index]),int(xs[index+1])
            crop=image[y0+2:y1-2,left+2:right-2]
            raw,conf=recognize(crop,numeric=True)
            filename=out/f'row-{row_index}-{column["key"]}.png'
            cv2.imwrite(str(filename),crop)
            corners=np.array([[[left,y0],[right,y0],[right,y1],[left,y1]]],dtype='float32')
            original=cv2.perspectiveTransform(corners,inverse)[0]
            lo=original.min(axis=0); hi=original.max(axis=0)
            bbox={'x':float(lo[0]/metadata['originalWidth']),'y':float(lo[1]/metadata['originalHeight']),
                  'width':float((hi[0]-lo[0])/metadata['originalWidth']),'height':float((hi[1]-lo[1])/metadata['originalHeight']),
                  'polygon':[[float(x/metadata['originalWidth']),float(y/metadata['originalHeight'])] for x,y in original]}
            cells.append({'columnKey':column['key'],'rawText':raw,'value':grade(raw),'confidence':conf,'bbox':bbox,'cropPath':str(filename)})
        rows.append({'rowIndex':row_index,'externalId':identifier,'identifierConfidence':confidence,'rowCropPath':str(row_file),'cells':cells})
    return {**metadata,'rows':rows}

def render_pdf(payload):
    if not dependencies()['pdf']:
        raise RuntimeError('Chưa có bộ đọc PDF. Chạy npm run ocr:setup trước khi nhập PDF.')
    import pypdfium2 as pdfium
    out=Path(payload['outputDir']); out.mkdir(parents=True,exist_ok=True)
    document=pdfium.PdfDocument(payload['path']); files=[]
    if len(document)>100:
        document.close()
        raise RuntimeError('Mỗi PDF được nhập tối đa 100 trang.')
    try:
        for i in range(len(document)):
            page=document[i]; bitmap=page.render(scale=200/72)
            filename=out/f'pdf-page-{i+1}.png'; bitmap.to_pil().save(filename)
            bitmap.close(); page.close(); files.append(str(filename))
    finally:
        document.close()
    return {'files':files}

def dispatch(payload):
    command=payload.get('command')
    if command=='health':
        deps=dependencies()
        cached=len(list(MODEL_DIR.rglob('*.onnx'))) if MODEL_DIR.exists() else 0
        return {'dependencies':deps,'ready':all(deps.values()) and cached>=2,'modelLoaded':ENGINE is not None,
                'cachedModels':cached,
                'model':'PP-OCRv5 mobile / English','threads':2,'python':sys.version.split()[0]}
    if command=='inspect': return inspect(payload)
    if command=='ocr': return run_ocr(payload)
    if command=='photo_ocr':
        from PIL import Image, ImageOps
        hint_profile = payload.get('profile') or ''
        base_payload = {**payload, 'command': 'report_ocr', 'preferUpright': True}
        if hint_profile:
            scan = dispatch({**base_payload, 'profile': hint_profile})
        else:
            scan = dispatch({**base_payload, 'autoProfile': True})
        if not any(c['role'].startswith('score:') for c in scan['columns']):
            from ocr_report import PROFILES
            fallback_profiles = [p for p in PROFILES if p != hint_profile]
            for profile in fallback_profiles:
                candidate = dispatch({**base_payload, 'profile': profile, 'skipTextFallback': True})
                if candidate['rows'] and any(c['role'].startswith('score:') for c in candidate['columns']):
                    scan = candidate
                    break
        out = Path(payload['outputDir'])
        out.mkdir(parents=True, exist_ok=True)
        with Image.open(payload['path']) as original:
            import cv2, numpy as np
            image = ImageOps.exif_transpose(original).convert('RGB')
            bgr = cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2BGR)
            if not payload.get('skipRowCrops'):
                for i, row in enumerate(scan['rows']):
                    polys = [cell['polygon'] for cell in row if cell.get('polygon') and len(cell['polygon']) == 4]
                    if not polys:
                        continue
                    first_p = np.asarray(polys[0], dtype='float32') * [image.width, image.height]
                    last_p = np.asarray(polys[-1], dtype='float32') * [image.width, image.height]
                    quad = np.array([first_p[0], last_p[1], last_p[2], first_p[3]], dtype='float32')
                    top_vec = quad[1] - quad[0]
                    tilt_deg = abs(float(np.degrees(np.arctan2(top_vec[1], top_vec[0]))))
                    filename = out / f'row-{i}.jpg'
                    if tilt_deg > 0.6:
                        rw = max(20, int(round(max(np.linalg.norm(quad[1] - quad[0]), np.linalg.norm(quad[2] - quad[3])))))
                        rh = max(12, int(round(max(np.linalg.norm(quad[3] - quad[0]), np.linalg.norm(quad[2] - quad[1])))))
                        pad = max(3, int(round(rh * 0.15)))
                        dst = np.array([[pad, pad], [rw + pad - 1, pad], [rw + pad - 1, rh + pad - 1], [pad, rh + pad - 1]], dtype='float32')
                        M = cv2.getPerspectiveTransform(quad, dst)
                        warped = cv2.warpPerspective(bgr, M, (rw + 2 * pad, rh + 2 * pad), borderValue=(255, 255, 255))
                        cv2.imwrite(str(filename), warped)
                    else:
                        points = [p for poly in polys for p in poly]
                        box = (max(0, int(min(p[0] for p in points)*image.width)),
                               max(0, int(min(p[1] for p in points)*image.height)),
                               min(image.width, int(max(p[0] for p in points)*image.width)+1),
                               min(image.height, int(max(p[1] for p in points)*image.height)+1))
                        image.crop(box).save(filename)
                    scan.setdefault('rowCrops', {})[str(i)] = str(filename)

            # Build ONE single labeled contact-sheet PNG of all uncertain non-blank score cells (up to 36 cells).
            # Because Ollama caches the image tokens in KV cache across identical-prefix prompts, querying #1..#N
            # on the SAME sheet encodes the image ONCE (~34s) and then reads each cell in ~0.5s on CPU!
            if not payload.get('skipScoreRefinement') and scan['rows']:
                from score_refinement import crop_polygon
                score_col_indices = [
                    idx for idx, col in enumerate(scan['columns'])
                    if str(col.get('role', '')).startswith('score:')
                ]
                candidates = []
                for row_idx, row_cells in enumerate(scan['rows']):
                    for col_idx in score_col_indices:
                        if col_idx >= len(row_cells):
                            continue
                        cell = row_cells[col_idx]
                        if cell.get('blank') or not cell.get('polygon'):
                            continue
                        conf = float(cell.get('confidence', 0.0) or 0.0)
                        if conf < 0.95:
                            candidates.append((conf, row_idx, col_idx, cell))
                candidates.sort(key=lambda item: item[0])
                selected = []
                for conf, row_idx, col_idx, cell in candidates[:36]:
                    raw_crop = crop_polygon(bgr, cell['polygon'])
                    if raw_crop is None or not raw_crop.size or min(raw_crop.shape[:2]) < 5:
                        continue
                    selected.append((conf, row_idx, col_idx, cell, raw_crop))
                if selected:
                    n_sel = len(selected)
                    grid_cols = min(6, max(2, int(np.ceil(np.sqrt(n_sel * 1.4)))))
                    grid_rows = (n_sel + grid_cols - 1) // grid_cols
                    box_w, box_h = 152, 78
                    label_bar = 22
                    canvas = np.full((grid_rows * box_h + 2, grid_cols * box_w + 2, 3), 255, dtype=np.uint8)
                    sheet_cells = []
                    for idx_num, (conf, row_idx, col_idx, cell, raw_crop) in enumerate(selected, start=1):
                        gr = (idx_num - 1) // grid_cols
                        gc = (idx_num - 1) % grid_cols
                        x0, y0 = gc * box_w, gr * box_h
                        cv2.rectangle(canvas, (x0, y0), (x0 + box_w, y0 + label_bar), (242, 245, 248), -1)
                        cv2.putText(
                            canvas, f'#{idx_num}', (x0 + 6, y0 + 16),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.52, (185, 28, 28), 2, cv2.LINE_AA,
                        )
                        ch, cw = raw_crop.shape[:2]
                        avail_w, avail_h = box_w - 12, box_h - label_bar - 8
                        scale = min(avail_w / float(cw), avail_h / float(ch))
                        nw = max(8, int(round(cw * scale)))
                        nh = max(8, int(round(ch * scale)))
                        resized = cv2.resize(
                            raw_crop,
                            (nw, nh),
                            interpolation=cv2.INTER_CUBIC if scale > 1 else cv2.INTER_AREA,
                        )
                        ox = x0 + (box_w - nw) // 2
                        oy = y0 + label_bar + (box_h - label_bar - nh) // 2
                        canvas[oy:oy + nh, ox:ox + nw] = resized
                        cv2.rectangle(canvas, (x0, y0), (x0 + box_w, y0 + box_h), (80, 92, 108), 1)
                        sheet_cells.append({
                            'index': idx_num,
                            'rowIdx': row_idx,
                            'colIdx': col_idx,
                            'colLabel': str(scan['columns'][col_idx].get('label', '')),
                            'stage1Raw': str(cell.get('raw', '')),
                            'stage1Conf': conf,
                        })
                    sheet_path = out / 'vision-contact-sheet.png'
                    cv2.imwrite(str(sheet_path), canvas)
                    scan['visionSheet'] = {
                        'path': str(sheet_path),
                        'cells': sheet_cells,
                    }
        return scan
    if command=='report_ocr':
        from ocr_report import calibrated_report_image, registered_report_image, scan_report_image
        from score_refinement import refine_scan, small_number_reader
        scan = registered_report_image(payload['path'], recognize)
        if scan is None:
            scan = calibrated_report_image(payload['path'], recognize)
        if scan is None:
            scan = scan_report_image(
                payload, preprocess=preprocess, detect_grid=detect_grid,
                line_centers=line_centers, recognize=recognize, grade=grade,
                detect_text=detect_page_text,
            )
        if not payload.get('skipScoreRefinement'):
            model_path = MODEL_DIR / "PP-OCRv6_rec_small.onnx"
            if not model_path.is_file():
                model_path = Path(__file__).resolve().parents[2] / "AI/models/PP-OCRv6_rec_small.onnx"
            if model_path.is_file():
                small = small_number_reader(model_path)
                scan = refine_scan(scan, payload['path'], small, grade,
                                   id_digits=payload.get("identifierDigits"))
            else:
                small = None
            if scan['rows']:
                scan = refine_handwritten_report(scan, payload['path'], payload.get('scoreDecimals'), small)
        return scan
    if command=='render_ocr_report':
        from ocr_report import render_report
        return render_report(payload)
    if command=='render_pdf': return render_pdf(payload)
    raise RuntimeError('Lệnh worker không được hỗ trợ.')

if __name__=='__main__':
    if '--download-models' in sys.argv:
        engine()
        import numpy as np
        engine()(np.full((96,160,3),255,dtype='uint8'),use_det=True,use_cls=False,use_rec=False)
        recognize(np.full((48,160,3),255,dtype='uint8'))
        print('PP-OCRv5 mobile đã được tải và kiểm tra.'); sys.exit(0)
    for line in sys.stdin:
        message={}
        try:
            message=json.loads(line)
            started=time.perf_counter()
            result=dispatch(message)
            result['elapsedSeconds']=round(time.perf_counter()-started,3)
            print(json.dumps({'id':message.get('id'),'result':result},ensure_ascii=False),flush=True)
        except Exception as error:
            print(json.dumps({'id':message.get('id'),'error':str(error)},ensure_ascii=False),flush=True)
