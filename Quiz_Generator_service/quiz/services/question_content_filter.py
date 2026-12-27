import re
import unicodedata


ENGLISH_PATTERNS = (
    r"\bwho\s+(?:is|was)\s+(?:the\s+)?"
    r"(?:author|writer|lecturer|instructor|presenter)\s+of\s+"
    r"(?:this|the)\s+(?:lecture|document|presentation|handout|slides?)\b",

    r"\bwho\s+(?:wrote|prepared|presented|authored)\s+"
    r"(?:this|the)\s+(?:lecture|document|presentation|handout|slides?)\b",

    r"\b(?:this|the)\s+(?:lecture|document|presentation|handout)\s+"
    r"(?:was|is)\s+(?:written|prepared|presented|authored)\s+by\b",

    r"\b(?:on|in)\s+which\s+(?:page|slide)\s+"
    r"(?:is|was|does|did|can)\b",

    r"\bwhat\s+is\s+the\s+(?:page|slide)\s+number\b",

    r"\bwhich\s+reference\s+is\s+(?:listed|cited)\s+"
    r"in\s+(?:this|the)\s+(?:lecture|document|references|bibliography)\b",

    r"\bwho\s+is\s+listed\s+as\s+the\s+author\b",
)


ARABIC_PATTERNS = (
    r"من\s+(?:هو\s+)?(?:مؤلف|كاتب|معد|مقدم|محاضر)\s+"
    r"(?:هذه|هذا|المحاضرة|المستند|العرض)",

    r"من\s+(?:كتب|الف|اعد|قدم)\s+"
    r"(?:هذه|هذا|المحاضرة|المستند|العرض)",

    r"(?:ما|كم)\s+(?:هو\s+)?رقم\s+"
    r"(?:الصفحة|الشريحة)",

    r"في\s+اي\s+(?:صفحة|شريحة)\s+"
    r"(?:ورد|ذكر|تم|يوجد|يظهر)",

    r"اي\s+مرجع\s+(?:ورد|ذكر|ادرج)\s+"
    r"في\s+(?:قائمة\s+المراجع|المحاضرة)",

    r"(?:هذه|هذي)\s+المحاضرة\s+"
    r"(?:من\s+تاليف|من\s+اعداد|اعدها|قدمها)",
)


PATTERNS = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in ENGLISH_PATTERNS + ARABIC_PATTERNS
)


def normalize_content(text):
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"[\u064b-\u065f\u0670\u0640]", "", text)
    text = text.translate(str.maketrans("أإآٱى", "ااااي"))
    return " ".join(text.casefold().split())


def is_educational_question(question):
    if not isinstance(question, dict):
        return False

    text = question.get("question_text")

    if not isinstance(text, str) or not text.strip():
        return False

    normalized = normalize_content(text)

    return not any(
        pattern.search(normalized)
        for pattern in PATTERNS
    )
