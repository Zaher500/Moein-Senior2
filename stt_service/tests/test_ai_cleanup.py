from types import SimpleNamespace
from unittest.mock import patch

from stt.ai_cleanup import (
    build_rewrite_prompt,
    clean_long_transcript_with_qwen_client,
    clean_transcript_with_qwen_client,
    split_text_into_chunks,
)


def test_build_rewrite_prompt_contains_main_text():
    raw_text = "هذا نص خام"
    prompt = build_rewrite_prompt(raw_text)

    assert "<MAIN_TEXT>" in prompt
    assert raw_text in prompt


def test_clean_transcript_returns_empty_for_blank_input():
    assert clean_transcript_with_qwen_client("") == ""
    assert clean_transcript_with_qwen_client("   ") == ""


def make_response(text):
    return SimpleNamespace(
        message=SimpleNamespace(
            content=[
                SimpleNamespace(type="text", text=text)
            ]
        )
    )


@patch("stt.ai_cleanup.cohere_client")
def test_clean_transcript_returns_cleaned_text(mock_client):
    mock_client.chat.return_value = make_response("نص منظف")

    result = clean_transcript_with_qwen_client("نص خام")

    assert result == "نص منظف"
    mock_client.chat.assert_called_once()


@patch("stt.ai_cleanup.cohere_client")
def test_clean_transcript_falls_back_when_output_empty(mock_client):
    mock_client.chat.return_value = make_response("   ")

    assert clean_transcript_with_qwen_client("نص خام") == "نص خام"


@patch("stt.ai_cleanup.cohere_client")
def test_clean_transcript_falls_back_on_request_error(mock_client):
    mock_client.chat.side_effect = Exception("Network error")

    assert clean_transcript_with_qwen_client("نص خام") == "نص خام"


def test_split_text_into_chunks_returns_empty_list():
    assert split_text_into_chunks("") == []
    assert split_text_into_chunks("   ") == []


def test_split_text_into_chunks_preserves_content():
    text = "word1 word2 word3 word4 word5"
    chunks = split_text_into_chunks(text, max_chars=11)

    assert len(chunks) >= 2
    assert " ".join(chunk["text"] for chunk in chunks) == text
    assert all(len(chunk["text"]) <= 11 for chunk in chunks)


def test_split_text_into_chunks_returns_positions():
    text = "aaa bbb ccc ddd"
    chunks = split_text_into_chunks(text, max_chars=7)

    assert " ".join(chunk["text"] for chunk in chunks) == text
    assert all(len(chunk["text"]) <= 7 for chunk in chunks)

    for chunk in chunks:
        assert text[chunk["start"]:chunk["end"]].strip() == chunk["text"]


@patch("stt.ai_cleanup.MAX_CHARS_PER_CHUNK", 11)
@patch("stt.ai_cleanup.rewrite_chunk_with_aya")
def test_clean_long_transcript_cleans_each_chunk(mock_rewrite):
    mock_rewrite.side_effect = lambda **kwargs: (
        f"CLEAN[{kwargs['main_text']}]",
        {"accepted": True},
    )

    result = clean_long_transcript_with_qwen_client(
        "part1 part2 part3 part4"
    )

    assert "CLEAN[" in result
    assert mock_rewrite.call_count >= 2


@patch("stt.ai_cleanup.split_text_into_chunks", return_value=[])
def test_clean_long_transcript_falls_back_when_no_chunks(mock_split):
    raw_text = "نص خام"

    assert clean_long_transcript_with_qwen_client(raw_text) == raw_text
    mock_split.assert_called_once()


@patch("stt.ai_cleanup.split_text_into_chunks")
def test_clean_long_transcript_returns_empty_for_blank_input(mock_split):
    assert clean_long_transcript_with_qwen_client("   ") == ""
    mock_split.assert_not_called()