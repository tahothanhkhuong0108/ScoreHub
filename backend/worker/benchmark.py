"""Reproducible reference-blind diagnostic benchmark; labels are used only after OCR."""
import json
import time
import statistics
import threading
from pathlib import Path
import psutil
from worker import run_ocr,grade

ROOT=Path(__file__).resolve().parents[1]
labels=json.loads((ROOT/'worker/evaluation/labels.json').read_text(encoding='utf-8'))
results=[]
for page in labels['pages']:
    started=time.perf_counter();peak=[0];stop=threading.Event()
    def sample():
        process=psutil.Process()
        while not stop.is_set():
            peak[0]=max(peak[0],process.memory_info().rss)
            stop.wait(.05)
    thread=threading.Thread(target=sample,daemon=True);thread.start()
    # The worker receives no ground-truth values, roster, or Excel file.
    try:
        output=run_ocr({'path':str(ROOT/page['path']),'outputDir':str(ROOT/'storage/benchmark'/page['group'].replace('/','-')),'columns':page['columns'],'identifierColumn':page['identifierColumn']})
    finally:
        stop.set();thread.join()
    elapsed=time.perf_counter()-started
    by_row={row['rowIndex']:row for row in output['rows']}
    metrics={'group':page['group'],'seconds':round(elapsed,3),'peakRSSMiB':round(peak[0]/1024**2,1),'cells':0,'correct':0,'missing':0,'identifiers':len(page['rows']),'correctIdentifiers':0,'autoAlignedCorrect':0,'highConfidence':0,'highConfidenceCorrect':0,'review':0,'observations':[]}
    for label in page['rows']:
        row=by_row.get(label['rowIndex'],{});identifier_correct=row.get('externalId')==label['externalId'];metrics['correctIdentifiers']+=int(identifier_correct)
        cells={cell['columnKey']:cell for cell in row.get('cells',[])}
        for key,expected in label['grades'].items():
            if expected is None:continue
            cell=cells.get(key,{});predicted=cell.get('value');correct=predicted==grade(expected);confidence=cell.get('confidence',0)
            metrics['cells']+=1;metrics['correct']+=int(correct);metrics['missing']+=int(predicted is None)
            metrics['autoAlignedCorrect']+=int(correct and identifier_correct and row.get('identifierConfidence',0)>=.9)
            metrics['highConfidence']+=int(predicted is not None and confidence>=.9)
            metrics['highConfidenceCorrect']+=int(predicted is not None and confidence>=.9 and correct)
            metrics['review']+=int(predicted is None or confidence<.9 or not identifier_correct or row.get('identifierConfidence',0)<.9)
            metrics['observations'].append({'rowIndex':label['rowIndex'],'column':key,'expected':expected,'predicted':predicted,'confidence':confidence,'identifierCorrect':identifier_correct})
    results.append(metrics)
    print(f"{page['group']}: {metrics['correct']}/{metrics['cells']} score cells; {elapsed:.2f}s; peak {metrics['peakRSSMiB']} MiB",flush=True)
summary={key:sum(row[key] for row in results) for key in ['cells','correct','missing','identifiers','correctIdentifiers','autoAlignedCorrect','highConfidence','highConfidenceCorrect','review']}
summary['medianSecondsPerPage']=round(statistics.median(r['seconds'] for r in results),3)
summary['peakRSSMiB']=max(r['peakRSSMiB'] for r in results)
report={'model':'PP-OCRv5 mobile English / RapidOCR 3.10.0 / ONNX Runtime CPU, 2 threads','sample':'3 physical pages, manually transcribed; photo/scan duplicates excluded; diagnostic only','summary':summary,'pages':results}
(ROOT/'storage/benchmark').mkdir(parents=True,exist_ok=True)
(ROOT/'storage/benchmark/report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
lines=['# Đo OCR local trên máy hiện tại','',f"Model: {report['model']}.",'', 'Mẫu chẩn đoán gồm 3 trang vật lý từ 3 bộ dữ liệu; nhãn được đọc thủ công từ ảnh. Chỉ chọn một phiên bản ảnh cho mỗi trang. Hai ô khó xác định/gạch sửa được loại khỏi nhãn. Không dùng Excel hay nhãn làm đầu vào OCR.','', '| Bộ dữ liệu | Ô đúng / ô có nhãn | Mã học sinh đúng | Thời gian cả trang | RSS đỉnh |','| --- | ---: | ---: | ---: | ---: |']
for r in results:lines.append(f"| {r['group']} | {r['correct']}/{r['cells']} | {r['correctIdentifiers']}/{r['identifiers']} | {r['seconds']:.2f} s | {r['peakRSSMiB']:.1f} MiB |")
lines+=['',f"Đúng ở mức ô: **{summary['correct']}/{summary['cells']} ({100*summary['correct']/summary['cells']:.1f}%)**. Ô chưa đọc được: {summary['missing']}. Đúng đồng thời điểm và mã học sinh đủ tin cậy để tự ghép: {summary['autoAlignedCorrect']}/{summary['cells']}.",'',f"Trong {summary['highConfidence']} ô có giá trị hợp lệ và confidence ≥ 0,90, có {summary['highConfidenceCorrect']} ô đúng theo nhãn. Có {summary['review']}/{summary['cells']} ô cần người kiểm tra khi tính cả độ chắc chắn của mã học sinh.",'', 'Đây là mẫu nhỏ để phát hiện giới hạn, không phải đánh giá đại diện toàn bộ 41 ảnh và không phải các chỉ số nghiên cứu trong PDF. Thời gian trang đầu bao gồm tải model vào RAM. Kết quả cho thấy cần kiểm duyệt ảnh và ghép hàng cho tài liệu khó; confidence của OCR chưa được hiệu chuẩn thành xác suất đúng.','', 'Chạy lại: `npm run benchmark`. Nhãn: `worker/evaluation/labels.json`. Báo cáo chi tiết: `storage/benchmark/report.json`.']
(ROOT.parent/'docs/OCR_BENCHMARK.md').write_text('\n'.join(lines)+'\n',encoding='utf-8')
