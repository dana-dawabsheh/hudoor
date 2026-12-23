// Excel files: one workbook per course, and a zip with every course
const load = (src, name) => window[name] ? Promise.resolve() : new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = no; document.head.append(s);
});
const LETTER = { present: 'P', late: 'L', absent: 'A', excused: 'E', guest: 'G', guestlate: 'GL' };
const FILL = { P: 'FFDFF1E7', L: 'FFFFE9B8', A: 'FFF3C1BC', E: 'FFE1E8F7', G: 'FFD5E9ED', GL: 'FFFFE9B8' };
const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const safeFile = t => t.replace(/[\\/:*?"<>|]/g, '-').trim();

// columns: [title, width, centred?]
function sheet(wb, name, columns, rows) {
  let tab = name.replace(/:/g, '.').replace(/[\\/*?[\]]/g, ' ').trim().slice(0, 28) || 'Section';
  for (let n = 2, base = tab; wb.worksheets.some(w => w.name.toLowerCase() === tab.toLowerCase()); n++) tab = `${base} ${n}`;
  const ws = wb.addWorksheet(tab, { views: [{ state: 'frozen', xSplit: Math.min(2, columns.length - 1), ySplit: 1 }] });
  ws.columns = columns.map(([, width, mid]) => ({ width, style: { alignment: { vertical: 'middle', horizontal: mid ? 'center' : 'left' } } }));
  const head = ws.addRow(columns.map(c => c[0]));
  head.height = 34;
  head.eachCell(c => { c.fill = fill('FF0B4450'); c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }; c.alignment = { ...c.alignment, wrapText: true, vertical: 'middle' }; });
  rows.forEach(r => ws.addRow(r));
  ws.eachRow((row, i) => i > 1 && row.eachCell({ includeEmpty: true }, c => { c.border = { bottom: { style: 'thin', color: { argb: 'FFD3DFE0' } } }; }));
  if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: columns.length } };
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' };
  return ws;
}
const standing = r => r.level === 'over' ? 'At the limit' : r.level === 'near' ? 'One absence left' : 'OK';
function paintStanding(ws, col, rows) {
  rows.forEach((r, i) => {
    if (r.level) { const c = ws.getCell(i + 2, col); c.fill = fill(r.level === 'over' ? 'FFF3C1BC' : 'FFFFE9B8'); c.font = { name: 'Calibri', size: 11, bold: true }; }
  });
}

// sections: [{ sec, done, rows, labs }] of one course
async function workbook(sections, dateOf, timeOf) {
  await load('vendor/exceljs.min.js', 'ExcelJS');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Hudoor';

  const all = sections.flatMap(s => s.rows.map(r => ({ ...r, sec: s.sec, held: s.done.length })));
  const sum = sheet(wb, 'Summary', [['Student number', 16], ['Name', 28], ['Section', 20], ['Labs held', 9, 1], ['Attended', 10, 1], ['Lates', 8, 1],
    ['As guest', 9, 1], ['Missed', 9, 1], ['Absences from lates', 13, 1], ['Total absences', 11, 1], ['Limit', 8, 1], ['Standing', 18], ['Excused', 10, 1],
    ['Lab sheet marks', 11, 1], ['Out of', 8, 1], ['Lab sheet %', 11, 1]],
    all.map(r => [r.id, r.name, r.sec.name, r.held, r.attended, r.late, r.guest, r.missed, r.fromLate, r.total, r.sec.limit, standing(r), r.excused, r.got, r.of, r.of ? r.got / r.of : null]));
  sum.getColumn(16).numFmt = '0%';
  paintStanding(sum, 12, all);

  for (const { sec, done, rows } of sections) {
    const ws = sheet(wb, sec.name, [['Student number', 16], ['Name', 28], ...done.map(d => [`${d.title}\n${dateOf(d)}`, 13, 1]),
      ['Attended', 10, 1], ['Lates', 8, 1], ['Total absences', 11, 1], ['Standing', 18], ['Lab sheet marks', 11, 1], ['Out of', 8, 1]],
      rows.map(r => [r.id, r.name, ...r.cells.map(c => LETTER[c]), r.attended, r.late, r.total, standing(r), r.got, r.of]));
    rows.forEach((r, i) => r.cells.forEach((c, k) => { ws.getCell(i + 2, k + 3).fill = fill(FILL[LETTER[c]]); }));
    paintStanding(ws, done.length + 6, rows);
    const at = rows.length + 3;
    ws.getCell(at, 1).value = 'P present, L late, A absent, E excused, G guest in another section, GL guest and late. 3 lates count as 1 absence.';
    ws.getCell(at, 1).font = { name: 'Calibri', size: 11, italic: true, color: { argb: 'FF50666B' } };
  }

  sheet(wb, 'Labs', [['Section', 20], ['Lab', 20], ['Date', 15], ['Started', 10, 1], ['Present', 10, 1], ['Late', 8, 1], ['Absent', 9, 1], ['Excused', 10, 1], ['Guests hosted', 11, 1], ['Lab sheets submitted', 13, 1]],
    sections.flatMap(({ sec, labs }) => labs.map(l => [sec.name, l.title, dateOf(l), timeOf(l.createdAt), l.present, l.late, l.absent, l.excused, l.guests, l.submitted ?? 'No sheet'])));
  sheet(wb, 'Excuses', [['Student number', 16], ['Name', 28], ['Section', 20], ['Lab', 20], ['Date', 15], ['Reason', 45]],
    sections.flatMap(({ sec, done, rows }) => rows.flatMap(r => r.cells.map((c, i) => c === 'excused' ? [r.id, r.name, sec.name, done[i].title, dateOf(done[i]), r.notes[i] || 'No reason given'] : null).filter(Boolean))));
  return wb.xlsx.writeBuffer();
}

function save(data, type, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

export async function saveSection(data, dateOf, timeOf) {
  save(await workbook([data], dateOf, timeOf), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', safeFile(`${data.sec.course} ${data.sec.name}`) + '.xlsx');
}

// courses: arrays of section data, one array per course
export async function saveAll(courses, dateOf, timeOf) {
  await load('vendor/fflate.js', 'fflate');
  const files = {};
  for (const c of courses) {
    let name = safeFile(c[0].sec.course) || 'Course';
    for (let n = 2, base = name; files[name + '.xlsx']; n++) name = `${base} ${n}`;
    files[name + '.xlsx'] = new Uint8Array(await workbook(c, dateOf, timeOf));
  }
  const d = new Date(), today = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-');
  save(fflate.zipSync(files, { level: 0 }), 'application/zip', `Hudoor ${today}.zip`);
}
