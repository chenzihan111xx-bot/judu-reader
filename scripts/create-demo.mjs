import { mkdir, writeFile } from 'node:fs/promises';
import {
  PDFDocument, PDFHexString, PDFString, StandardFonts, beginText, endText,
  rgb, setFillingColor, setFontAndSize, setTextMatrix, showText,
} from 'pdf-lib';

const directory = new URL('../public/demo/', import.meta.url);
const pdf = await PDFDocument.create();
const { context } = pdf;
const page = pdf.addPage([595, 842]);
const latin = await pdf.embedFont(StandardFonts.Helvetica);
const descriptor = context.register(context.obj({
  Type: 'FontDescriptor', FontName: 'STSong-Light', Flags: 6,
  FontBBox: [-250, -143, 600, 880], Ascent: 880, Descent: -120, CapHeight: 880, ItalicAngle: 0, StemV: 90,
}));
const cidFont = context.register(context.obj({
  Type: 'Font', Subtype: 'CIDFontType0', BaseFont: 'STSong-Light',
  CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('GB1'), Supplement: 4 },
  FontDescriptor: descriptor, DW: 1000,
}));
const chinese = context.register(context.obj({
  Type: 'Font', Subtype: 'Type0', BaseFont: 'STSong-Light', Encoding: 'UniGB-UCS2-H',
  DescendantFonts: [cidFont],
}));
const chineseName = page.node.newFontDictionary('DemoChinese', chinese);
const ink = rgb(.14, .16, .16);
const muted = rgb(.33, .37, .36);
const rule = rgb(.74, .77, .76);
const pageY = top => page.getHeight() - top;

function line(top, text, { size = 13, x = 56, color = ink, english = false } = {}) {
  if (english) {
    page.drawText(text, { x, y: pageY(top), font: latin, size, color });
    return;
  }
  const hex = text.split('').map(character => character.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  page.pushOperators(
    beginText(),
    setFillingColor(color),
    setFontAndSize(chineseName, size),
    setTextMatrix(1, 0, 0, 1, x, pageY(top)),
    showText(PDFHexString.of(hex)),
    endText(),
  );
}

function ruleLine(x1, y1, x2, y2) {
  page.drawLine({ start: { x: x1, y: pageY(y1) }, end: { x: x2, y: pageY(y2) }, color: rule, thickness: 1 });
}

line(83, '聚读使用示例', { size: 24 });
ruleLine(56, 108, 539, 108);
line(151, '阅读时，可以先把注意力放在当前高亮的句子上。');
line(179, '点击高亮的上方或下方，就可以切换到上一句或下一句。');
line(207, '遇到想记下的词时，选中文字，再打开划词工具栏。');
line(235, '你也可以导入自己的 PDF，调整字号和字体。');
line(283, 'Read one sentence at a time. Use the arrow keys to move between sentences.', { size: 12, english: true });
line(309, 'Select a word to translate it or save it as a vocabulary card.', { size: 12, english: true });
line(371, '表 1  常用阅读操作', { size: 12, color: muted });

const columns = [56, 176, 539];
const rows = [391, 425, 459, 493];
page.drawRectangle({ x: columns[0], y: pageY(rows[1]), width: columns.at(-1) - columns[0], height: 34, color: rgb(.95, .96, .96) });
for (const x of columns) ruleLine(x, rows[0], x, rows.at(-1));
for (const y of rows) ruleLine(columns[0], y, columns.at(-1), y);
for (const [index, [left, right]] of [
  ['功能', '操作'],
  ['切换句子', '点击高亮的上方或下方'],
  ['收藏译文', '点击译文末尾的星标'],
].entries()) {
  line(rows[index] + 22, left, { x: 68, size: 12 });
  line(rows[index] + 22, right, { x: 188, size: 12 });
}
line(545, '收藏后，可以从左栏打开单词卡，或跳回它所在的原文。');
pdf.setTitle('聚读使用示例');
await mkdir(directory, { recursive: true });
await writeFile(new URL('judu-sample.pdf', directory), await pdf.save());
