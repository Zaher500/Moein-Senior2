import io
import os
from pydoc import text
import re
import arabic_reshaper
from bidi.algorithm import get_display
from bidi import algorithm as bidi_algorithm
import unicodedata

# =========================================================
# PDF imports
# =========================================================

from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    SimpleDocTemplate,
    Spacer,
    Flowable,
    Table,
    TableStyle,
    HRFlowable,
)
from reportlab.lib import colors
# =========================================================
# Word imports
# =========================================================

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt,RGBColor
from docx.enum.table import WD_TABLE_DIRECTION


pdf_arabic_reshaper = arabic_reshaper.ArabicReshaper(
    configuration={
        "delete_harakat": False,
        "shift_harakat_position": True,
    }
)

# =========================================================
# TEXT / DIRECTION HELPERS
# =========================================================

ARABIC_PATTERN = re.compile(r"[\u0600-\u06FF]")
# LRM = "\u200E"   # Left-to-Right Mark
# RLM = "\u200F"   # Right-to-Left Mark
# LRI = "\u2066"   # Left-to-Right Isolate
# RLI = "\u2067"   # Right-to-Left Isolate
# PDI = "\u2069"   # Pop Directional Isolate
# LTR_NEUTRAL_CHARS = set("()[]{}<>:/\\-–—_.;,+=#%&*@!?")

def contains_arabic(text: str) -> bool:
    """
    Check whether text contains Arabic characters.
    """
    return bool(ARABIC_PATTERN.search(text))


def detect_base_direction(text: str) -> str:
    """
    Detect paragraph direction from the first strong letter.

    Returns:
        R -> Arabic / RTL
        L -> English / LTR
    """

    for char in text:

        if re.match(r"[\u0600-\u06FF]", char):
            return "R"

        if char.isalpha():
            return "L"

    return "L"


def remove_markdown(text: str) -> str:
    """
    Remove simple Markdown markers for PDF.

    Example:
        **CMMI** -> CMMI
    """

    text = re.sub(
        r"\*\*(.*?)\*\*",
        r"\1",
        text
    )

    text = re.sub(
        r"__(.*?)__",
        r"\1",
        text
    )

    return text


def is_horizontal_rule(line: str) -> bool:

    return bool(
        re.fullmatch(
            r"(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}",
            line.strip()
        )
    )

def split_pdf_styled_runs(text: str):
    """
    Return (text, italic, bold) tuples.
    """

    pattern = re.compile(
        r"(?<!\*)(?P<stars>\*{1,3})(?!\*)"
        r"(?=\S)(?P<star_text>[^*\n]+?)(?<!\s)"
        r"(?P=stars)(?!\*)"
        r"|"
        r"(?<!_)(?P<underscores>_{2,3})(?!_)"
        r"(?=\S)(?P<underscore_text>[^\n]+?)(?<!\s)"
        r"(?P=underscores)(?!_)"
    )

    parts = []

    last_index = 0

    for match in pattern.finditer(text):

        if match.start() > last_index:

            parts.append(
                (text[last_index:match.start()], False, False)
            )

        marker = (
            match.group("stars")
            or match.group("underscores")
        )

        content = (
            match.group("star_text")
            or match.group("underscore_text")
        )

        italic = len(marker) in (1, 3)

        bold = len(marker) in (2, 3)

        parts.append(
            (content, italic, bold)
        )

        last_index = match.end()

    if last_index < len(text):

        parts.append(
            (text[last_index:], False, False)
        )

    return parts

# =========================================================
# MARKDOWN TABLE HELPERS
# =========================================================

def split_markdown_table_row(line: str):

    line = line.strip()

    if line.startswith("|"):
        line = line[1:]

    if line.endswith("|") and not line.endswith(r"\|"):
        line = line[:-1]

    return [
        cell.strip().replace(r"\|", "|")
        for cell in re.split(r"(?<!\\)\|", line)
    ]


def read_markdown_table(lines, start):

    if start + 1 >= len(lines):
        return None, start

    header = split_markdown_table_row(
        lines[start]
    )

    separator = split_markdown_table_row(
        lines[start + 1]
    )

    if len(header) < 2:
        return None, start

    if len(header) != len(separator):
        return None, start

    if not all(
        re.fullmatch(r":?-{3,}:?", cell)
        for cell in separator
    ):
        return None, start

    rows = [header]

    index = start + 2

    while index < len(lines):

        line = lines[index].strip()

        if not line or not re.search(r"(?<!\\)\|", line):
            break

        cells = split_markdown_table_row(line)

        if len(cells) != len(header):
            break

        rows.append(cells)

        index += 1

    return rows, index


# =========================================================
# PDF FONT
# =========================================================

def register_pdf_font():
    """
    Register a Unicode font that supports Arabic
    and its matching italic variant if available.
    """

    possible_fonts = [

        # Windows
        r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\tahoma.ttf",
        r"C:\Windows\Fonts\segoeui.ttf",

        # Linux
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
    ]

    italic_fonts = {
        "arial.ttf": "ariali.ttf",
        "segoeui.ttf": "segoeuii.ttf",
        "dejavusans.ttf": "DejaVuSans-Oblique.ttf",
        "freesans.ttf": "FreeSansOblique.ttf",
    }

    bold_fonts = {
    "arial.ttf": "arialbd.ttf",
    "tahoma.ttf": "tahomabd.ttf",
    "segoeui.ttf": "segoeuib.ttf",
    "dejavusans.ttf": "DejaVuSans-Bold.ttf",
    "freesans.ttf": "FreeSansBold.ttf",
}

    for font_path in possible_fonts:

        if os.path.exists(font_path):

            # Register regular font
            pdfmetrics.registerFont(
                TTFont(
                    "SummaryFont",
                    font_path
                )
            )
            # Find matching bold font
            bold_filename = bold_fonts.get(
                os.path.basename(font_path).lower()
            )

            bold_path = font_path

            if bold_filename:

                candidate_path = os.path.join(
                    os.path.dirname(font_path),
                    bold_filename
                )

                if os.path.exists(candidate_path):

                    bold_path = candidate_path

            pdfmetrics.registerFont(
                TTFont(
                    "SummaryFontBold",
                    bold_path
                )
            )
            # Find matching italic font
            italic_filename = italic_fonts.get(
                os.path.basename(font_path).lower()
            )

            if italic_filename:

                italic_path = os.path.join(
                    os.path.dirname(font_path),
                    italic_filename
                )

                if os.path.exists(italic_path):

                    pdfmetrics.registerFont(
                        TTFont(
                            "SummaryFontItalic",
                            italic_path
                        )
                    )

            return "SummaryFont"

    raise FileNotFoundError(
        "No Arabic-compatible font was found. "
        "Please install Arial, Tahoma, "
        "Segoe UI, DejaVu Sans, or FreeSans."
    )


# =========================================================
# PDF TEXT PREPARATION
# =========================================================

def prepare_visual_text(
    text: str,
    base_direction: str
) -> str:
    """
    Convert ONE logical line into visual PDF text.

    Arabic reshaping + BiDi are performed after
    the text has already been wrapped into a line.

    This prevents Arabic paragraph lines from
    appearing in reverse vertical order.
    """

    if not text:
        return ""

    # Pure English / LTR
    if not contains_arabic(text):
        return text

    # Connect Arabic characters
    reshaped = pdf_arabic_reshaper.reshape(text)

    # Handle Arabic + English mixed direction
    visual = get_display(
        reshaped,
        base_dir=base_direction
    )

    return visual

def prepare_visual_pdf_runs(runs, base_direction):
    """
    Apply Arabic shaping and BiDi while preserving
    italic and bold formatting.
    """

    text = "".join(
        segment for segment, _, _ in runs
    )

    if not text:
        return []

    # Pure English text
    if not contains_arabic(text):
        return runs

    # Preserve normal text rendering
    if not any(
        italic or bold
        for _, italic, bold in runs
    ):

        return [
            (
                prepare_visual_text(text, base_direction),
                False,
                False
            )
        ]

    # Shape the complete logical line
    reshaped_text = pdf_arabic_reshaper.reshape(text)

    # Track character formatting
    styles = []

    for segment, italic, bold in runs:

        shaped = pdf_arabic_reshaper.reshape(segment)

        styles.extend(
            [(italic, bold)] * len(shaped)
        )

    # Safe fallback when shaping changes character counts
    if len(styles) != len(reshaped_text):

        return [
            (
                prepare_visual_text(text, base_direction),
                False,
                False
            )
        ]

    # Initialize BiDi storage
    storage = bidi_algorithm.get_empty_storage()

    storage["base_level"] = (
        1 if base_direction == "R" else 0
    )

    storage["base_dir"] = base_direction

    bidi_algorithm.get_embedding_levels(
        reshaped_text,
        storage
    )

    # Attach both formatting flags
    for char, (italic, bold) in zip(
        storage["chars"],
        styles
    ):

        char["italic"] = italic
        char["bold"] = bold

    # Apply BiDi
    bidi_algorithm.explicit_embed_and_overrides(
        storage, False
    )

    bidi_algorithm.resolve_weak_types(
        storage, False
    )

    bidi_algorithm.resolve_neutral_types(
        storage, False
    )

    bidi_algorithm.resolve_implicit_levels(
        storage, False
    )

    bidi_algorithm.reorder_resolved_levels(
        storage, False
    )

    bidi_algorithm.apply_mirroring(
        storage, False
    )

    # Merge visual characters with matching formatting
    visual_runs = []

    for char in storage["chars"]:

        value = char["ch"]
        italic = char["italic"]
        bold = char["bold"]

        if (
            visual_runs
            and visual_runs[-1][1] == italic
            and visual_runs[-1][2] == bold
        ):

            previous_text, _, _ = visual_runs[-1]

            visual_runs[-1] = (
                previous_text + value,
                italic,
                bold
            )

        else:

            visual_runs.append(
                (value, italic, bold)
            )

    return visual_runs



def visual_width(
    text: str,
    font_name: str,
    font_size: float,
    base_direction: str
) -> float:
    """
    Calculate the real width of the text
    after Arabic shaping and BiDi processing.
    """

    visual = prepare_visual_text(
        text,
        base_direction
    )

    return pdfmetrics.stringWidth(
        visual,
        font_name,
        font_size
    )

def get_pdf_run_font(font_name, italic, bold, text):

    candidates = []

    if bold and italic:

        candidates.append(
            f"{font_name}BoldItalic"
        )

    if bold:

        candidates.append(
            f"{font_name}Bold"
        )

    if italic:

        candidates.append(
            f"{font_name}Italic"
        )

    registered_fonts = pdfmetrics.getRegisteredFontNames()

    for candidate in candidates:

        if candidate not in registered_fonts:
            continue

        font = pdfmetrics.getFont(candidate)

        supports_text = all(
            font.face.charToGlyph.get(ord(char), 0)
            for char in text
            if not char.isspace()
        )

        if supports_text:
            return candidate

    # Fallback to regular font
    return font_name


def visual_pdf_runs_width(
    visual_runs,
    font_name,
    font_size
):

    total_width = 0

    for segment, italic, bold in visual_runs:

        run_font = get_pdf_run_font(
            font_name,
            italic,
            bold,
            segment
        )

        total_width += pdfmetrics.stringWidth(
            segment,
            run_font,
            font_size
        )

    return total_width


# =========================================================
# PDF TEXT WRAPPING
# =========================================================

def wrap_logical_text(
    text: str,
    max_width: float,
    font_name: str,
    font_size: float,
    base_direction: str
):
    """
    Wrap text BEFORE applying final BiDi rendering.

    Important:
    Each resulting line is later processed separately.

    This prevents the problem where a complete Arabic
    paragraph is reversed first and then wrapped by ReportLab.
    """

    words = text.split()

    if not words:
        return [""]

    lines = []

    current_line = words[0]

    for word in words[1:]:

        candidate = f"{current_line} {word}"

        candidate_width = visual_width(
            candidate,
            font_name,
            font_size,
            base_direction
        )

        if candidate_width <= max_width:

            current_line = candidate

        else:

            lines.append(current_line)

            current_line = word

    if current_line:

        lines.append(current_line)

    return lines


def wrap_pdf_styled_runs(
    text,
    max_width,
    font_name,
    font_size,
    base_direction
):

    runs = split_pdf_styled_runs(text)

    # Preserve formatting for each character
    styled_chars = [
        (char, italic, bold)
        for segment, italic, bold in runs
        for char in segment
    ]

    plain_text = "".join(
        char for char, _, _ in styled_chars
    )

    def merge_runs(chars):

        merged = []

        for char, italic, bold in chars:

            if (
                merged
                and merged[-1][1] == italic
                and merged[-1][2] == bold
            ):

                previous, _, _ = merged[-1]

                merged[-1] = (
                    previous + char,
                    italic,
                    bold
                )

            else:

                merged.append(
                    (char, italic, bold)
                )

        return merged

    words = [
        styled_chars[match.start():match.end()]
        for match in re.finditer(r"\S+", plain_text)
    ]

    if not words:
        return [[]]

    lines = []

    current_line = words[0]

    for word in words[1:]:

        space_italic = (
            current_line[-1][1]
            and word[0][1]
        )

        space_bold = (
            current_line[-1][2]
            and word[0][2]
        )

        candidate = (
            current_line
            + [(" ", space_italic, space_bold)]
            + word
        )

        visual_runs = prepare_visual_pdf_runs(
            merge_runs(candidate),
            base_direction
        )

        candidate_width = visual_pdf_runs_width(
            visual_runs,
            font_name,
            font_size
        )

        if candidate_width <= max_width:

            current_line = candidate

        else:

            lines.append(
                prepare_visual_pdf_runs(
                    merge_runs(current_line),
                    base_direction
                )
            )

            current_line = word

    if current_line:

        lines.append(
            prepare_visual_pdf_runs(
                merge_runs(current_line),
                base_direction
            )
        )

    return lines

def prepare_pdf_lines(
    text,
    max_width,
    font_name,
    font_size,
    base_direction
):

    runs = split_pdf_styled_runs(text)

    # Preserve existing behavior for normal text
    if not any(
        italic or bold
        for _, italic, bold in runs
    ):

        logical_lines = wrap_logical_text(
            text=text,
            max_width=max_width,
            font_name=font_name,
            font_size=font_size,
            base_direction=base_direction
        )

        return [
            [
                (
                    prepare_visual_text(
                        line,
                        base_direction
                    ),
                    False,
                    False
                )
            ]
            for line in logical_lines
        ]

    # Formatted text
    return wrap_pdf_styled_runs(
        text=text,
        max_width=max_width,
        font_name=font_name,
        font_size=font_size,
        base_direction=base_direction
    )

def draw_pdf_runs(
    canvas,
    visual_runs,
    x,
    y,
    font_name,
    font_size,
    direction
):

    if direction == "R":

        total_width = visual_pdf_runs_width(
            visual_runs,
            font_name,
            font_size
        )

        x -= total_width

    for segment, italic, bold in visual_runs:

        run_font = get_pdf_run_font(
            font_name,
            italic,
            bold,
            segment
        )

        canvas.setFont(
            run_font,
            font_size
        )

        if italic and run_font not in (
            f"{font_name}Italic",
            f"{font_name}BoldItalic"
        ):

            canvas.saveState()

            try:

                canvas.translate(x, y)

                canvas.transform(
                    1, 0,
                    0.18, 1,
                    0, 0
                )

                canvas.drawString(
                    0,
                    0,
                    segment
                )

            finally:

                canvas.restoreState()

        else:

            canvas.drawString(
                x,
                y,
                segment
            )

        x += pdfmetrics.stringWidth(
            segment,
            run_font,
            font_size
        )

# =========================================================
# CUSTOM PDF TEXT BLOCK
# =========================================================

class BidiTextBlock(Flowable):
    """
    Custom ReportLab Flowable for:

        - Arabic
        - English
        - Mixed Arabic + English

    The important difference from Paragraph:

    Paragraph may wrap the text again after we process BiDi.

    This class wraps exactly once, then draws every line
    directly on the PDF canvas.
    """

    def __init__(
        self,
        text,
        font_name,
        font_size=11,
        leading=17,
        space_after=6,
        direction=None,
        text_color=colors.black
    ):

        super().__init__()

        self.text = text

        self.font_name = font_name

        self.font_size = font_size

        self.leading = leading

        self.space_after = space_after

        self.text_color = text_color

        self.direction = (
            direction
            or detect_base_direction(text)
        )

        self.lines = []

        self.available_width = 0

    def wrap(
        self,
        avail_width,
        avail_height
    ):

        self.available_width = avail_width

        self.lines = prepare_pdf_lines(
            text=self.text,
            max_width=avail_width,
            font_name=self.font_name,
            font_size=self.font_size,
            base_direction=self.direction
        )

        self.width = avail_width

        self.height = (
            len(self.lines) * self.leading
            + self.space_after
        )

        return (
            self.width,
            self.height
        )

    def draw(self):

        canvas = self.canv

        canvas.setFillColor(self.text_color)

        y = (
            self.height
            - self.leading
        )

        for visual_runs in self.lines:

            if self.direction == "R":
                x = self.available_width
            else:
                x = 0

            draw_pdf_runs(
                canvas=canvas,
                visual_runs=visual_runs,
                x=x,
                y=y,
                font_name=self.font_name,
                font_size=self.font_size,
                direction=self.direction
            )

            y -= self.leading

# =========================================================
# CUSTOM PDF LIST ITEM
# =========================================================

class BidiListItem(Flowable):
    """
    Custom bullet / numbered list item.

    The marker (• / 1. / 2.) is drawn separately
    from the actual text.

    This prevents BiDi from moving the marker to
    the wrong side.
    """

    def __init__(
        self,
        text,
        marker,
        font_name,
        font_size=11,
        leading=17,
        space_after=5,
        indent=0
    ):

        super().__init__()

        self.text = text

        self.marker = marker

        self.font_name = font_name

        self.font_size = font_size

        self.leading = leading

        self.space_after = space_after

        self.indent = max(0, indent)

        self.direction = detect_base_direction(
            text
        )

        self.lines = []

    def wrap(
        self,
        avail_width,
        avail_height
    ):

        self.available_width = avail_width

        # Width of:
        # •
        # 1.
        # 2.
        self.marker_width = pdfmetrics.stringWidth(
            self.marker,
            self.font_name,
            self.font_size
        )

        # Space between marker and text
        self.gap = 10

        self.effective_indent = min(
        self.indent,
        avail_width / 2
         )

        self.text_width = max(
            1,
            avail_width
            - self.marker_width
            - self.gap
            - self.effective_indent
        )

        self.lines = prepare_pdf_lines(
            text=self.text,
            max_width=self.text_width,
            font_name=self.font_name,
            font_size=self.font_size,
            base_direction=self.direction
        )

        self.width = avail_width

        self.height = (
            len(self.lines) * self.leading
            + self.space_after
        )

        return (
            self.width,
            self.height
        )

    def draw(self):

        canvas = self.canv

        canvas.setFont(
            self.font_name,
            self.font_size
        )

        y = (
            self.height
            - self.leading
        )

        if self.direction == "R":

            marker_x = (
                self.available_width
                - self.effective_indent
            )

            canvas.drawRightString(
                marker_x,
                y,
                self.marker
            )

            text_x = (
                marker_x
                - self.marker_width
                - self.gap
            )

        else:

            marker_x = self.effective_indent

            canvas.drawString(
                marker_x,
                y,
                self.marker
            )

            text_x = (
                marker_x
                + self.marker_width
                + self.gap
            )


        for visual_runs in self.lines:

            draw_pdf_runs(
                canvas=canvas,
                visual_runs=visual_runs,
                x=text_x,
                y=y,
                font_name=self.font_name,
                font_size=self.font_size,
                direction=self.direction
            )

            y -= self.leading

def build_pdf_table(rows, font_name, available_width):

    column_count = len(rows[0])

    is_rtl_table = any(
        unicodedata.bidirectional(char) in ("R", "AL")
        for cell in rows[0]
        for char in remove_markdown(cell)
)

    column_width = available_width / column_count

    table_data = []

    for row in rows:

        table_row = []

        ordered_row = row[::-1] if is_rtl_table else row

        for cell in ordered_row:

            # clean_text = remove_markdown(cell)
            clean_text = cell

            table_row.append(
                BidiTextBlock(
                    text=clean_text,
                    font_name=font_name,
                    font_size=10,
                    leading=15,
                    space_after=2
                )
            )

        table_data.append(table_row)

    table = Table(
        table_data,
        colWidths=[column_width] * column_count,
        repeatRows=1,
        hAlign="CENTER"
    )

    table.setStyle(
        TableStyle([
            (
                "BACKGROUND",
                (0, 0),
                (-1, 0),
                colors.HexColor("#E2E8F0")
            ),
            (
                "GRID",
                (0, 0),
                (-1, -1),
                0.5,
                colors.HexColor("#CBD5E1")
            ),
            (
                "VALIGN",
                (0, 0),
                (-1, -1),
                "TOP"
            ),
            (
                "LEFTPADDING",
                (0, 0),
                (-1, -1),
                7
            ),
            (
                "RIGHTPADDING",
                (0, 0),
                (-1, -1),
                7
            ),
            (
                "TOPPADDING",
                (0, 0),
                (-1, -1),
                6
            ),
            (
                "BOTTOMPADDING",
                (0, 0),
                (-1, -1),
                6
            )
        ])
    )

    return table

# =========================================================
# PDF EXPORT
# =========================================================

def generate_pdf(summary_text: str):
    """
    Generate PDF from stored summary text.

    Supports:
        - Arabic
        - English
        - Arabic + English mixed text
        - Headings
        - Bullet lists
        - Numbered lists
    """
    summary_text = summary_text.replace("\u2011", "-")
    buffer = io.BytesIO()

    font_name = register_pdf_font()

    document = SimpleDocTemplate(
        buffer,

        pagesize=A4,

        rightMargin=50,
        leftMargin=50,

        topMargin=50,
        bottomMargin=50,

        title="Lecture Summary"
    )

    elements = []

    # =====================================================
    # Process summary line-by-line
    # =====================================================

    lines = summary_text.splitlines()

    index = 0

    while index < len(lines):

        # Detect Markdown table
        table_rows, next_index = read_markdown_table(
            lines,
            index
        )

        if table_rows is not None:

            elements.append(
                build_pdf_table(
                    rows=table_rows,
                    font_name=font_name,
                    available_width=document.width - 12
                )
            )

            elements.append(
                Spacer(1, 8)
            )

            index = next_index

            continue

        # Process normal line
        raw_line = lines[index]

        index += 1

        expanded_line = raw_line.expandtabs(4)

        indent_spaces = (
            len(expanded_line)
            - len(expanded_line.lstrip(" "))
        )

        list_indent = indent_spaces * 5

        line = raw_line.strip()

        # =================================================
        # Detect Markdown horizontal rule
        # =================================================

        if is_horizontal_rule(line):

            elements.append(
                HRFlowable(
                    width="100%",
                    thickness=0.6,
                    color=colors.HexColor("#94A3B8"),
                    spaceBefore=4,
                    spaceAfter=4,
                    hAlign="CENTER"
                )
            )

            continue

        # =================================================
        # Empty line
        # =================================================

        if not line:

            elements.append(
                Spacer(
                    1,
                    8
                )
            )

            continue

        # =================================================
        # Detect Markdown heading
        # =================================================

        heading_level = None

        if line.startswith("### "):

            heading_level = 3

            line = line[4:]

        elif line.startswith("## "):

            heading_level = 2

            line = line[3:]

        elif line.startswith("# "):

            heading_level = 1

            line = line[2:]

        # =================================================
        # Detect bullet
        # =================================================

        is_bullet = False

        if line.startswith(
            (
                "- ",
                "* ",
                "• "
            )
        ):

            is_bullet = True

            line = line[2:].strip()

        # =================================================
        # Detect numbered list
        # =================================================

        # numbered_match = re.match(
        #     r"^(\d+)\.\s+(.*)",
        #     line
        # )

        # number = None

        # if numbered_match:

        #     number = numbered_match.group(1)

        #     line = numbered_match.group(2)
        numbered_match = re.match(
            r"^(\d+)\.\s+(.*)",
            line
        )

        number = None

        if numbered_match and heading_level is None:

            number = numbered_match.group(1)

            line = numbered_match.group(2)

        # # =================================================
        # # Remove **markdown**
        # # =================================================

        # line = remove_markdown(
        #     line
        # )

        # =================================================
        # Heading
        # =================================================

        if heading_level:

            if heading_level == 1:

                font_size = 18

                leading = 24

            elif heading_level == 2:

                font_size = 15

                leading = 21

            else:

                font_size = 13

                leading = 19

            elements.append(
                BidiTextBlock(
                    text=line,

                    font_name=font_name,

                    font_size=font_size,

                    leading=leading,

                    space_after=8,

                    text_color=colors.HexColor("#14322B")
                )
            )

            continue

        # =================================================
        # Bullet
        # =================================================

        if is_bullet:

            elements.append(
                BidiListItem(
                    text=line,

                    marker="•",

                    font_name=font_name,

                    font_size=11,

                    leading=17,

                    space_after=5,

                    indent=list_indent
                )
            )

            continue

        # =================================================
        # Numbered list
        # =================================================

        if number:

            elements.append(
                BidiListItem(
                    text=line,

                    marker=f"{number}.",

                    font_name=font_name,

                    font_size=11,

                    leading=17,

                    space_after=5,

                    indent=list_indent
                )
            )

            continue

        # =================================================
        # Normal paragraph
        # =================================================

        elements.append(
            BidiTextBlock(
                text=line,

                font_name=font_name,

                font_size=11,

                leading=17,

                space_after=6
            )
        )

    # =====================================================
    # Build PDF
    # =====================================================

    document.build(
        elements
    )

    buffer.seek(0)

    return buffer


# =========================================================
# WORD RTL HELPERS
# =========================================================

def set_paragraph_rtl(paragraph):
    """
    Set RTL paragraph direction and logical alignment.
    """

    paragraph_properties = paragraph._p.get_or_add_pPr()

    # Remove existing BiDi property
    existing_bidi = paragraph_properties.find(
        qn("w:bidi")
    )

    if existing_bidi is not None:
        paragraph_properties.remove(existing_bidi)

    # Set RTL direction
    bidi = OxmlElement("w:bidi")
    bidi.set(qn("w:val"), "1")

    # Insert BiDi in the correct XML order
    paragraph_properties.insert_element_before(
        bidi,
        "w:adjustRightInd",
        "w:snapToGrid",
        "w:spacing",
        "w:ind",
        "w:contextualSpacing",
        "w:mirrorIndents",
        "w:suppressOverlap",
        "w:jc",
        "w:textDirection",
        "w:textAlignment",
        "w:textboxTightWrap",
        "w:outlineLvl",
        "w:divId",
        "w:cnfStyle",
        "w:rPr",
        "w:sectPr",
        "w:pPrChange"
    )

    # Logical alignment
    alignment = paragraph_properties.get_or_add_jc()

    alignment.set(
        qn("w:val"),
        "start"
    )

def set_run_rtl(run):
    """
    Set only an Arabic Word run to RTL.

    English runs inside the same paragraph stay LTR.
    """

    run_properties = (
        run._r.get_or_add_rPr()
    )

    existing_rtl = run_properties.find(
        qn("w:rtl")
    )

    if existing_rtl is None:

        rtl = OxmlElement(
            "w:rtl"
        )

        rtl.set(
            qn("w:val"),
            "1"
        )

        run_properties.append(
            rtl
        )

def set_run_ltr(run):
    """
    Explicitly force a Word run to LTR.
    """

    run_properties = run._r.get_or_add_rPr()

    rtl = run_properties.find(
        qn("w:rtl")
    )

    if rtl is None:
        rtl = OxmlElement("w:rtl")
        run_properties.append(rtl)

    rtl.set(
        qn("w:val"),
        "0"
    )

# =========================================================
# WORD MIXED ARABIC / ENGLISH
# =========================================================

def split_directional_runs(text: str):
    """
    Generic Unicode-based splitter for mixed Arabic/English text.

    Handles:
        - Arabic
        - English
        - Numbers
        - Parentheses
        - Brackets
        - Quotes
        - Colons
        - Slashes
        - Dashes
        - General punctuation

    No lecture-specific words are used.
    """

    if not text:
        return []

    base_direction = detect_base_direction(text)

    # -----------------------------------------------------
    # Strong direction of a character
    # -----------------------------------------------------

    def strong_direction(char):

        bidi = unicodedata.bidirectional(char)

        # Arabic / RTL scripts
        if bidi in ("R", "AL"):
            return "R"

        # Latin + numbers
        if bidi in ("L", "EN", "AN"):
            return "L"

        # Neutral character
        return None

    length = len(text)

    raw_directions = [
        strong_direction(char)
        for char in text
    ]

    # -----------------------------------------------------
    # Previous strong direction
    # -----------------------------------------------------

    previous_direction = [None] * length
    previous_distance = [None] * length

    last_direction = None
    last_index = None

    for i in range(length):

        previous_direction[i] = last_direction

        if last_index is not None:
            previous_distance[i] = i - last_index

        if raw_directions[i] is not None:
            last_direction = raw_directions[i]
            last_index = i

    # -----------------------------------------------------
    # Next strong direction
    # -----------------------------------------------------

    next_direction = [None] * length
    next_distance = [None] * length

    last_direction = None
    last_index = None

    for i in range(length - 1, -1, -1):

        next_direction[i] = last_direction

        if last_index is not None:
            next_distance[i] = last_index - i

        if raw_directions[i] is not None:
            last_direction = raw_directions[i]
            last_index = i

    # -----------------------------------------------------
    # Resolve punctuation / spaces / brackets
    # -----------------------------------------------------

    resolved = []

    for i, char in enumerate(text):

        direction = raw_directions[i]

        if direction is not None:
            resolved.append(direction)
            continue

        prev_dir = previous_direction[i]
        next_dir = next_direction[i]

        prev_dist = previous_distance[i]
        next_dist = next_distance[i]

        category = unicodedata.category(char)

        # -------------------------------------------------
        # Opening brackets / opening quotation marks
        #
        # (
        # [
        # {
        #
        # Attach them to what comes AFTER.
        #
        # Example:
        # عربي (English)
        #
        # "(" becomes LTR.
        # -------------------------------------------------

        if category in ("Ps", "Pi"):

            direction = (
                next_dir
                or prev_dir
                or base_direction
            )

        # -------------------------------------------------
        # Closing brackets / closing quotation marks
        #
        # )
        # ]
        # }
        #
        # Attach them to what came BEFORE.
        # -------------------------------------------------

        elif category in ("Pe", "Pf"):

            direction = (
                prev_dir
                or next_dir
                or base_direction
            )

        # -------------------------------------------------
        # Spaces
        # -------------------------------------------------

        elif char.isspace():

            # If both sides have the same direction,
            # keep the space with them.
            if (
                prev_dir
                and next_dir
                and prev_dir == next_dir
            ):
                direction = prev_dir

            # Otherwise prefer the previous text.
            else:
                direction = (
                    prev_dir
                    or next_dir
                    or base_direction
                )

        # -------------------------------------------------
        # Other punctuation:
        #
        # :
        # ;
        # ,
        # .
        # /
        # -
        # _
        # etc.
        # -------------------------------------------------

        else:

            if (
                prev_dir
                and next_dir
                and prev_dir == next_dir
            ):

                direction = prev_dir

            elif prev_dir and next_dir:

                # Attach neutral punctuation to
                # the nearest strong text.
                if (
                    prev_dist is not None
                    and next_dist is not None
                ):

                    if prev_dist <= next_dist:
                        direction = prev_dir
                    else:
                        direction = next_dir

                else:

                    direction = (
                        prev_dir
                        or next_dir
                    )

            else:

                direction = (
                    prev_dir
                    or next_dir
                    or base_direction
                )

        resolved.append(direction)

    # -----------------------------------------------------
    # Merge characters with the same direction into runs
    # -----------------------------------------------------

    parts = []

    current_text = text[0]
    current_direction = resolved[0]

    for i in range(1, length):

        direction = resolved[i]

        if direction == current_direction:

            current_text += text[i]

        else:

            parts.append(
                (
                    current_text,
                    current_direction
                )
            )

            current_text = text[i]
            current_direction = direction

    parts.append(
        (
            current_text,
            current_direction
        )
    )

    return parts


def add_directional_text(
    paragraph,
    text: str,
    bold: bool = False,
    italic: bool = False
):
    """
    Add mixed Arabic/English text using real Word
    RTL/LTR run properties.

    No hidden Unicode direction characters are inserted.
    """

    directional_parts = split_directional_runs(
        text
    )

    for segment, direction in directional_parts:

        run = paragraph.add_run(
            segment
        )

        run.bold = bold

        if italic:
            run.italic = True

            if direction == "R":
                run.font.cs_italic = True

        if direction == "R":

            set_run_rtl(
                run
            )

        else:

            set_run_ltr(
                run
            )

# =========================================================
# WORD MARKDOWN
# =========================================================

def add_markdown_runs(
    paragraph,
    text: str
):
    """
    Support Markdown bold and italic formatting
    while preserving Arabic / English direction.
    """

    parts = re.split(
        r"(\*\*.*?\*\*|\*(?!\*)(?=\S)[^*\n]+?(?<!\s)\*(?!\*))",
        text
    )

    for part in parts:

        if not part:
            continue

        # Bold Markdown
        if (
            part.startswith("**")
            and part.endswith("**")
        ):

            add_directional_text(
                paragraph,
                part[2:-2],
                bold=True
            )

        # Italic Markdown
        elif (
            part.startswith("*")
            and part.endswith("*")
            and len(part) > 2
        ):

            add_directional_text(
                paragraph,
                part[1:-1],
                italic=True
            )

        # Normal text
        else:

            add_directional_text(
                paragraph,
                part
            )


# =========================================================
# WORD EXPORT
# =========================================================

def build_word_table(document, rows):

    column_count = len(rows[0])

    is_rtl_table = any(
        unicodedata.bidirectional(char) in ("R", "AL")
        for cell in rows[0]
        for char in remove_markdown(cell)
)

    table = document.add_table(
        rows=len(rows),
        cols=column_count
    )

    table.style = "Table Grid"

    table.table_direction = (
    WD_TABLE_DIRECTION.RTL
    if is_rtl_table
    else WD_TABLE_DIRECTION.LTR
)

    for row_index, row in enumerate(rows):

        for column_index, text in enumerate(row):

            cell = table.cell(
                row_index,
                column_index
            )

            paragraph = cell.paragraphs[0]

            add_markdown_runs(
                paragraph,
                text
            )

            if detect_base_direction(text) == "R":

                set_paragraph_rtl(
                    paragraph
                )

            # Header row
            if row_index == 0:

                for run in paragraph.runs:
                    run.bold = True

                shading = OxmlElement("w:shd")

                shading.set(
                    qn("w:fill"),
                    "E2E8F0"
                )

                cell._tc.get_or_add_tcPr().append(
                    shading
                )

    return table

def add_word_horizontal_rule(document):

    paragraph = document.add_paragraph()

    paragraph.paragraph_format.space_before = Pt(4)
    paragraph.paragraph_format.space_after = Pt(4)
    paragraph.paragraph_format.line_spacing = Pt(2)

    paragraph_properties = (
        paragraph._p.get_or_add_pPr()
    )

    borders = OxmlElement("w:pBdr")

    bottom = OxmlElement("w:bottom")

    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), "5")
    bottom.set(qn("w:space"), "1")
    bottom.set(qn("w:color"), "94A3B8")

    borders.append(bottom)

    paragraph_properties.insert_element_before(
        borders,
        "w:shd",
        "w:tabs",
        "w:spacing",
        "w:ind",
        "w:jc"
    )

    return paragraph


def apply_word_list_indent(
    paragraph,
    indent,
    base_indent=0
):

    if indent <= 0:
        return

    total_indent = (base_indent + indent) * 20

    pPr = paragraph._p.get_or_add_pPr()

    ind = pPr.get_or_add_ind()

    ind.set(qn("w:start"), str(int(total_indent)))



def generate_word(summary_text: str):
    """
    Generate DOCX from stored Summary.

    Supports:
        - Arabic RTL
        - English LTR
        - Mixed Arabic / English
        - Markdown headings
        - Markdown bold
        - Bullets
        - Numbered lists
    """

    document = Document()

    for level in (1, 2, 3):

     document.styles[
        f"Heading {level}"
    ].font.color.rgb = RGBColor.from_string(
        "14322B"
    )

    document.core_properties.title = (
        "Lecture Summary"
    )

    # =====================================================
    # Process Summary
    # =====================================================

    lines = summary_text.splitlines()

    index = 0

    while index < len(lines):

        # Detect Markdown table
        table_rows, next_index = read_markdown_table(
            lines,
            index
        )

        if table_rows is not None:

            build_word_table(
                document=document,
                rows=table_rows
            )

            index = next_index

            continue

        # Process normal line
        raw_line = lines[index]

        index += 1

        expanded_line = raw_line.expandtabs(4)

        indent_spaces = (
            len(expanded_line)
            - len(expanded_line.lstrip(" "))
        )

        list_indent = indent_spaces * 5

        line = raw_line.strip()

        # =================================================
        # Detect Markdown horizontal rule
        # =================================================

        if is_horizontal_rule(line):

            add_word_horizontal_rule(document)

            continue

        # =================================================
        # Empty line
        # =================================================

        if not line:

            document.add_paragraph()

            continue

        # =================================================
        # Heading level 3
        # =================================================

        if line.startswith("### "):

            text = line[4:]

            paragraph = document.add_heading(
                "",
                level=3
            )

            add_markdown_runs(
                paragraph,
                text
            )

            if detect_base_direction(text) == "R":

                set_paragraph_rtl(
                    paragraph
                )

            continue

        # =================================================
        # Heading level 2
        # =================================================

        elif line.startswith("## "):

            text = line[3:]

            paragraph = document.add_heading(
                "",
                level=2
            )

            add_markdown_runs(
                paragraph,
                text
            )

            if detect_base_direction(text) == "R":

                set_paragraph_rtl(
                    paragraph
                )

            continue

        # =================================================
        # Heading level 1
        # =================================================

        elif line.startswith("# "):

            text = line[2:]

            paragraph = document.add_heading(
                "",
                level=1
            )

            add_markdown_runs(
                paragraph,
                text
            )

            if detect_base_direction(text) == "R":

                set_paragraph_rtl(
                    paragraph
                )

            continue

        # =================================================
        # Bullet
        # =================================================

        elif line.startswith(
            (
                "- ",
                "* ",
                "• "
            )
        ):

            text = line[2:].strip()

            paragraph = document.add_paragraph(
                style="List Bullet"
            )

            add_markdown_runs(
                paragraph,
                text
            )

            if detect_base_direction(text) == "R":

                set_paragraph_rtl(
                    paragraph
                )

            apply_word_list_indent(
            paragraph,
            list_indent,
            base_indent=18
            )

            continue

        # =================================================
        # Numbered list
        # =================================================

        numbered_match = re.match(r"^(\d+)\.\s+(.*)",line)


        if numbered_match:

            number = numbered_match.group(1)
            text = numbered_match.group(2)

            paragraph = document.add_paragraph()

            full_text = f"{number}. {text}"

            add_markdown_runs(
                paragraph,
                full_text
            )

            if detect_base_direction(text) == "R":
                set_paragraph_rtl(
                    paragraph
                )

            apply_word_list_indent(
                paragraph,
                list_indent
            )

            continue
        # =================================================
        # Normal paragraph
        # =================================================

        paragraph = document.add_paragraph()

        add_markdown_runs(
            paragraph,
            line
        )

        if detect_base_direction(line) == "R":

            set_paragraph_rtl(
                paragraph
            )

    # =====================================================
    # Save Word to memory
    # =====================================================

    buffer = io.BytesIO()

    document.save(
        buffer
    )

    buffer.seek(0)

    return buffer