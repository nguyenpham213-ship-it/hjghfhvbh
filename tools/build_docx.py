#!/usr/bin/env python3
"""Gộp docs/01 + docs/02 -> 1 file DOCX "final" bằng python-docx (native Word).

Tự parse Markdown (heading, đoạn, bảng, code block, list, blockquote, hr, và
inline **đậm** / *nghiêng* / `code` / [link](url)) -> DOCX có style Word chuẩn.

Chạy:  python3 tools/build_docx.py
Ra:    dist/Ball-Prediction-GameFi-Logic.docx
"""
import os
import re

from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
from docx.opc.constants import RELATIONSHIP_TYPE as RT

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
OUT = os.path.join(DIST, "Ball-Prediction-GameFi-Logic.docx")

TITLE = "Ball Prediction GameFi — Thiết kế Logic (Final)"
SUBTITLE = "Bản thiết kế logic + mô hình kinh tế • 2026-06-18"
INTRO = (
    "GameFi prediction **một chạm** kiểu \"viên bi\": người chơi *chạm* vào ô mà mình tin "
    "giá token (viên bi) sẽ **đi xuyên qua** sau ~10 giây. Bi đi qua ô nào → ai chạm ô đó "
    "**thắng**. Cả viên bi lẫn orderbook đều cập nhật **realtime**. Chỉ có **Yes** (không No), "
    "lưới **5 hàng**, định giá đúng theo **logic prediction**.\n\n"
    "Tài liệu gồm hai phần: **Phần A — Logic gameplay** (đọc trước) và **Phần B — Mô hình "
    "kinh tế**. Mọi con số kinh tế đã được kiểm chứng bằng mô phỏng Monte-Carlo trong `reference/`."
)

MONO = "Consolas"
PURPLE = RGBColor(0x6D, 0x20, 0x80)

# --------------------------------------------------------------------------- #
# Inline parsing
# --------------------------------------------------------------------------- #
TOKEN = re.compile(r"(\*\*.+?\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|\*[^*\s][^*]*?\*)")


def add_hyperlink(paragraph, url, text):
    part = paragraph.part
    r_id = part.relate_to(url, RT.HYPERLINK, is_external=True)
    hlink = OxmlElement("w:hyperlink")
    hlink.set(qn("r:id"), r_id)
    run = OxmlElement("w:r")
    rpr = OxmlElement("w:rPr")
    color = OxmlElement("w:color"); color.set(qn("w:val"), "1155CC"); rpr.append(color)
    u = OxmlElement("w:u"); u.set(qn("w:val"), "single"); rpr.append(u)
    run.append(rpr)
    t = OxmlElement("w:t"); t.text = text; run.append(t)
    hlink.append(run)
    paragraph._p.append(hlink)


def _run(p, text, bold, italic, mono=False):
    if text == "":
        return
    r = p.add_run(text)
    if bold:
        r.bold = True
    if italic:
        r.italic = True
    if mono:
        r.font.name = MONO
        r.font.size = Pt(9.5)
        r.font.color.rgb = RGBColor(0x9B, 0x22, 0x6B)


def add_runs(p, text, bold=False, italic=False):
    idx = 0
    for m in TOKEN.finditer(text):
        if m.start() > idx:
            _run(p, text[idx:m.start()], bold, italic)
        tok = m.group(0)
        if tok.startswith("**"):
            add_runs(p, tok[2:-2], True, italic)
        elif tok.startswith("`"):
            _run(p, tok[1:-1], bold, italic, mono=True)
        elif tok.startswith("["):
            mt = re.match(r"\[([^\]]+)\]\(([^)]+)\)", tok)
            add_hyperlink(p, mt.group(2), mt.group(1))
        elif tok.startswith("*"):
            add_runs(p, tok[1:-1], bold, True)
        idx = m.end()
    if idx < len(text):
        _run(p, text[idx:], bold, italic)


# --------------------------------------------------------------------------- #
# Block builders
# --------------------------------------------------------------------------- #
def shade(cell, fill):
    tcpr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear"); shd.set(qn("w:fill"), fill)
    tcpr.append(shd)


def add_code_block(doc, lines):
    t = doc.add_table(rows=1, cols=1)
    t.style = "Table Grid"
    cell = t.cell(0, 0)
    shade(cell, "F5F2F7")
    first = True
    for ln in lines:
        p = cell.paragraphs[0] if first else cell.add_paragraph()
        first = False
        pf = p.paragraph_format
        pf.space_after = Pt(0); pf.space_before = Pt(0); pf.line_spacing = 1.0
        r = p.add_run(ln)
        r.font.name = MONO
        r.font.size = Pt(8.5)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def add_md_table(doc, header, rows):
    t = doc.add_table(rows=1, cols=len(header))
    t.style = "Table Grid"
    for j, h in enumerate(header):
        c = t.rows[0].cells[j]
        shade(c, "EFE3F3")
        add_runs(c.paragraphs[0], h.strip(), bold=True)
    for row in rows:
        cells = t.add_row().cells
        for j in range(len(header)):
            add_runs(cells[j].paragraphs[0], (row[j] if j < len(row) else "").strip())
    for r in t.rows:
        for c in r.cells:
            for p in c.paragraphs:
                for run in p.runs:
                    run.font.size = Pt(9.5)


def add_heading_md(doc, level, text, title_state):
    if level == 1 and not title_state["used"]:
        title_state["used"] = True
        p = doc.add_paragraph(style="Title")
        add_runs(p, text)
        return
    style = f"Heading {min(level, 4)}"
    p = doc.add_paragraph(style=style)
    add_runs(p, text)


def add_quote(doc, text):
    p = doc.add_paragraph()
    p.paragraph_format.left_indent = Inches(0.3)
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(4)
    add_runs(p, text, italic=True)


def add_list_item(doc, text, ordered, level):
    base = "List Number" if ordered else "List Bullet"
    style = base if level == 0 else f"{base} {min(level + 1, 3)}"
    try:
        p = doc.add_paragraph(style=style)
    except KeyError:
        p = doc.add_paragraph(style=base)
    add_runs(p, text)


def add_hr(doc):
    p = doc.add_paragraph()
    ppr = p._p.get_or_add_pPr()
    pbdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    for k, v in (("w:val", "single"), ("w:sz", "6"), ("w:space", "1"), ("w:color", "B48AC4")):
        bottom.set(qn(k), v)
    pbdr.append(bottom)
    ppr.append(pbdr)


# --------------------------------------------------------------------------- #
# Markdown -> docx
# --------------------------------------------------------------------------- #
def is_table_sep(line):
    s = line.strip().strip("|")
    cells = [c.strip() for c in s.split("|")]
    return len(cells) >= 1 and all(re.fullmatch(r":?-{2,}:?", c) for c in cells)


def split_row(line):
    return [c.strip() for c in line.strip().strip("|").split("|")]


def render(doc, md, title_state):
    lines = md.split("\n")
    i, n = 0, len(lines)
    while i < n:
        line = lines[i]
        st = line.strip()

        if st.startswith("```"):  # code fence
            i += 1
            buf = []
            while i < n and not lines[i].strip().startswith("```"):
                buf.append(lines[i])
                i += 1
            i += 1
            add_code_block(doc, buf)
            continue

        if st.startswith("|") and i + 1 < n and is_table_sep(lines[i + 1]):  # table
            header = split_row(line)
            i += 2
            rows = []
            while i < n and lines[i].strip().startswith("|"):
                rows.append(split_row(lines[i]))
                i += 1
            add_md_table(doc, header, rows)
            continue

        m = re.match(r"(#{1,6})\s+(.*)", line)
        if m:
            add_heading_md(doc, len(m.group(1)), m.group(2).strip(), title_state)
            i += 1
            continue

        if st in ("---", "***", "___"):
            add_hr(doc)
            i += 1
            continue

        if st.startswith(">"):
            buf = []
            while i < n and lines[i].strip().startswith(">"):
                buf.append(re.sub(r"^\s*>\s?", "", lines[i]))
                i += 1
            add_quote(doc, " ".join(b for b in buf if b.strip()))
            continue

        lm = re.match(r"^(\s*)([-*]|\d+\.)\s+(.*)", line)
        if lm:
            while i < n:
                lm = re.match(r"^(\s*)([-*]|\d+\.)\s+(.*)", lines[i])
                if not lm:
                    break
                level = len(lm.group(1)) // 2
                ordered = lm.group(2).endswith(".")
                add_list_item(doc, lm.group(3).strip(), ordered, level)
                i += 1
            continue

        if st == "":
            i += 1
            continue

        # đoạn văn: gộp các dòng liền nhau
        buf = [line]
        i += 1
        while i < n and lines[i].strip() and not re.match(
            r"^(#{1,6}\s|>|\s*([-*]|\d+\.)\s|\|)", lines[i]
        ) and not lines[i].strip().startswith("```") and lines[i].strip() not in ("---", "***", "___"):
            buf.append(lines[i])
            i += 1
        p = doc.add_paragraph()
        add_runs(p, " ".join(buf))


def clean(md, part_header):
    md = re.sub(r"\A#\s+.*\n", part_header + "\n", md, count=1)
    md = md.replace("[`02-mo-hinh-kinh-te.md`](./02-mo-hinh-kinh-te.md)", "**Phần B — Mô hình kinh tế**")
    md = md.replace("[`01-thiet-ke-logic-gameplay.md`](./01-thiet-ke-logic-gameplay.md)", "**Phần A — Logic gameplay**")
    md = md.replace("[`../reference`](../reference)", "thư mục `reference/`")
    md = md.replace("[`../docs/02-mo-hinh-kinh-te.md`](../docs/02-mo-hinh-kinh-te.md)", "**Phần B**")
    return md


def main():
    os.makedirs(DIST, exist_ok=True)
    doc = Document()
    doc.styles["Normal"].font.name = "Calibri"
    doc.styles["Normal"].font.size = Pt(11)
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Inches(8.27), Inches(11.69)  # A4
    for m in ("left_margin", "right_margin"):
        setattr(sec, m, Inches(0.8))

    title_state = {"used": False}
    add_heading_md(doc, 1, TITLE, title_state)
    sp = doc.add_paragraph()
    r = sp.add_run(SUBTITLE)
    r.italic = True
    r.font.color.rgb = RGBColor(0x77, 0x77, 0x77)
    p = doc.add_paragraph()
    add_runs(p, INTRO)
    add_hr(doc)

    with open(os.path.join(ROOT, "docs/01-thiet-ke-logic-gameplay.md"), encoding="utf-8") as f:
        render(doc, clean(f.read(), "# PHẦN A — LOGIC GAMEPLAY"), title_state)
    add_hr(doc)
    with open(os.path.join(ROOT, "docs/02-mo-hinh-kinh-te.md"), encoding="utf-8") as f:
        render(doc, clean(f.read(), "# PHẦN B — MÔ HÌNH KINH TẾ"), title_state)

    doc.save(OUT)
    print(f"OK -> {OUT} ({os.path.getsize(OUT):,} bytes)")


if __name__ == "__main__":
    main()
