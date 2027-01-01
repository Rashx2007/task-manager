// ساخت فایل واقعی Word (.docx) — OOXML با لینک‌های بیرونی واقعی (relationship) و صفحه‌بندی مستقل
import JSZip from 'jszip';

const FONT = 'Vazirmatn';
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function xmlRun(text, { bold = false, size = 22, color = null, underline = false } = {}) {
  return `<w:r><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>${bold ? '<w:b/><w:bCs/>' : ''}${
    color ? `<w:color w:val="${color}"/>` : ''
  }<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${underline ? '<w:u w:val="single"/>' : ''}<w:rtl/><w:lang w:bidi="fa-IR"/></w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}

export function xmlParagraph(runs, { align = 'start', after = 80, line = 276, keepNext = false } = {}) {
  return `<w:p><w:pPr>${keepNext ? '<w:keepNext/>' : ''}<w:bidi/><w:spacing w:after="${after}" w:line="${line}" w:lineRule="auto"/><w:jc w:val="${align}"/></w:pPr>${runs}</w:p>`;
}

export function xmlPageBreak() {
  return '<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>';
}

export function xmlTable(cols, rows) {
  const grid = cols.map((c) => `<w:gridCol w:w="${c.w}"/>`).join('');
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="B9C2C8"/>`).join('');
  const head = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cols.map((c) => xmlCell(xmlRun(c.label, { bold: true, size: 18 }), { w: c.w, fill: 'EEF4F6', align: 'center' })).join('')}</w:tr>`;
  const body = rows.map((r) => `<w:tr>${r.map((cell, i) => xmlCell(cell, { w: cols[i].w })).join('')}</w:tr>`).join('');
  return `<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders>`
    + `<w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>`
    + `<w:tblGrid>${grid}</w:tblGrid>${head}${body}</w:tbl>`;
}

function xmlCell(content, { w, fill = null, align = 'start' } = {}) {
  return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ''}<w:vAlign w:val="top"/></w:tcPr>`
    + `<w:p><w:pPr><w:bidi/><w:spacing w:after="0" w:line="252" w:lineRule="auto"/><w:jc w:val="${align}"/></w:pPr>${content || xmlRun('')}</w:p></w:tc>`;
}

const pngSize = (buf) => ({
  w: buf.readUInt32BE(16),
  h: buf.readUInt32BE(20),
});

export function createDocx() {
  const parts = [];
  const rels = [];
  const media = [];
  let seq = 0;
  const nextId = () => `rId${++seq}`;

  return {
    paragraph(runs, opts) { parts.push(xmlParagraph(runs, opts)); return this; },
    raw(xml) { parts.push(xml); return this; },
    table(cols, rows) { parts.push(xmlTable(cols, rows)); parts.push(xmlParagraph('')); return this; },
    pageBreak() { parts.push(xmlPageBreak()); return this; },
    link(text, target, opts = {}) {
      const id = nextId();
      rels.push({ id, type: 'hyperlink', target });
      return `<w:hyperlink r:id="${id}">${xmlRun(text, { color: '0D7F93', underline: true, size: 18, ...opts })}</w:hyperlink>`;
    },
    image(buf) {
      const id = nextId();
      const file = `chart${media.length + 1}.png`;
      media.push({ id, file, buf });
      const { w, h } = pngSize(buf);
      const cx = 5760000;
      const cy = Math.round((cx * h) / w);
      const docId = ++seq;
      parts.push(`<w:p><w:pPr><w:bidi/><w:spacing w:after="120"/><w:jc w:val="center"/></w:pPr><w:r><w:drawing>`
        + `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${docId}" name="${file}"/>`
        + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>`
        + `<pic:nvPicPr><pic:cNvPr id="${docId}" name="${file}"/><pic:cNvPicPr/></pic:nvPicPr>`
        + `<pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
        + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`
        + `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
      return this;
    },

    async toBuffer() {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`);
      zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
      zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${parts.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/><w:bidi/></w:sectPr></w:body></w:document>`);
      zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:rtl/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:bidi/><w:spacing w:after="80"/></w:pPr></w:pPrDefault></w:docDefaults>`
        + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:bidi/><w:spacing w:after="80"/></w:pPr><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/><w:rtl/><w:lang w:bidi="fa-IR"/></w:rPr></w:style></w:styles>`);
      const relXml = rels.map((r) => `<Relationship Id="${r.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${r.type}" Target="${esc(r.target)}" TargetMode="External"/>`).join('')
        + media.map((m) => `<Relationship Id="${m.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.file}"/>`).join('')
        + `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;
      zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relXml}</Relationships>`);
      for (const m of media) zip.file(`word/media/${m.file}`, m.buf);
      return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    },
  };
}
