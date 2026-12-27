import os
import re
import unicodedata
from pathlib import Path
from threading import Lock

import numpy as np

from .generation_errors import EmbeddingGenerationError


MODEL_NAME = "BAAI/bge-m3"

ENGLISH_THRESHOLD = 0.80
ARABIC_THRESHOLD = 0.67
CROSS_TYPE_ANSWER_THRESHOLD = 0.80
MCQ_ANSWER_AWARE_THRESHOLD = 0.67

_model = None
_model_lock = Lock()


def normalize_question(text):
    text = unicodedata.normalize("NFKC", text)
    return " ".join(text.casefold().split())


def is_arabic(text):
    letters = [char for char in text if char.isalpha()]

    if not letters:
        return False

    arabic_count = sum(
        unicodedata.name(char, "").startswith("ARABIC") for char in letters
    )

    return arabic_count / len(letters) >= 0.5


def similarity_threshold(first, second):
    if is_arabic(first) and is_arabic(second):
        return ARABIC_THRESHOLD

    return ENGLISH_THRESHOLD


def encode_questions(texts):
    global _model

    with _model_lock:
        if _model is None:
            try:
                import torch
                from sentence_transformers import SentenceTransformer

                service_root = Path(__file__).resolve().parents[2]
                legacy_cache = service_root / "venv" / "hf_cache" / "hub"

                cache_folder = os.getenv("QUIZ_EMBEDDING_CACHE_DIR") or (
                    str(legacy_cache) if legacy_cache.exists() else None
                )

                device = os.getenv("QUIZ_EMBEDDING_DEVICE") or (
                    "cuda" if torch.cuda.is_available() else "cpu"
                )

                model = SentenceTransformer(
                    MODEL_NAME,
                    device=device,
                    cache_folder=cache_folder,
                    local_files_only=True,
                )

                model.max_seq_length = 256
                _model = model

            except Exception as exc:
                raise EmbeddingGenerationError(
                    "Failed to load semantic deduplication model"
                ) from exc

        try:
            return _model.encode(
                texts,
                batch_size=4,
                normalize_embeddings=True,
                convert_to_numpy=True,
                show_progress_bar=False,
            )

        except Exception as exc:
            raise EmbeddingGenerationError("Failed to encode questions") from exc


def get_mcq_answer(question):
    if question.get("question_type") != "MCQ":
        return None

    answer = question.get("correct_answer")

    if not isinstance(answer, str):
        return None

    answer = re.sub(
        r"^\s*[A-Da-d][.):]\s+",
        "",
        answer,
    ).strip()

    if not answer:
        return None

    if answer.casefold() in {
        "true",
        "false",
        "yes",
        "no",
        "all of the above",
        "none of the above",
        "a",
        "b",
        "c",
        "d",
    }:
        return None

    return answer


def is_true_statement(question):
    return (
        question.get("question_type") == "TRUE_FALSE"
        and str(question.get("correct_answer", "")).strip().casefold() == "true"
    )


class QuestionDeduplicator:
    def __init__(self, encoder=None):
        self.encoder = encoder or encode_questions
        self.accepted_texts = []
        self.accepted_vectors = []
        self.accepted_questions = []
        self.accepted_answer_vectors = []
        self.seen = set()

    def filter_questions(self, questions, quotas=None):
        remaining = dict(quotas) if quotas is not None else None
        candidates = []
        staged = set(self.seen)

        for question in questions:
            if not isinstance(question, dict):
                continue

            text = question.get("question_text")

            if not isinstance(text, str):
                continue

            normalized = normalize_question(text)
            question_type = question.get("question_type")

            if remaining is not None:
                if remaining.get(question_type, 0) <= 0:
                    continue

            key = (normalized, question_type) if remaining is not None else normalized

            if not normalized or normalized in self.seen or key in staged:
                continue

            staged.add(key)
            candidates.append((question, text, normalized))

        if not candidates:
            return []

        texts = [text for _, text, _ in candidates]

        answers = [get_mcq_answer(question) for question, _, _ in candidates]

        answer_indices = {}

        for index, answer in enumerate(answers):
            if answer:
                answer_indices[index] = len(texts)
                texts.append(answer)

        try:
            vectors = np.asarray(self.encoder(texts))

            if (
                vectors.ndim != 2
                or len(vectors) != len(texts)
                or vectors.shape[1] == 0
                or vectors.dtype.kind not in "fiu"
                or not np.isfinite(vectors).all()
            ):
                raise EmbeddingGenerationError("Invalid question embeddings")

            norms = np.linalg.norm(
                vectors.astype(np.float64),
                axis=1,
            )

            if not np.isfinite(norms).all() or np.any(norms <= 0):
                raise EmbeddingGenerationError("Invalid question embedding norms")

            if self.accepted_vectors:
                expected_dimension = self.accepted_vectors[0].shape[0]

                if vectors.shape[1] != expected_dimension:
                    raise EmbeddingGenerationError(
                        "Inconsistent question embedding dimensions"
                    )

        except EmbeddingGenerationError:
            raise

        except Exception as exc:
            raise EmbeddingGenerationError(
                "Failed to prepare question embeddings"
            ) from exc

        accepted = []

        for index, (question, text, normalized) in enumerate(candidates):
            vector = vectors[index]

            answer_vector = (
                vectors[answer_indices[index]] if index in answer_indices else None
            )

            question_type = question.get("question_type")

            if normalized in self.seen:
                continue

            if remaining is not None:
                if remaining.get(question_type, 0) <= 0:
                    continue

            duplicate = False

            for previous_text, previous_vector, previous_question in zip(
                self.accepted_texts,
                self.accepted_vectors,
                self.accepted_questions,
            ):
                similarity = float(np.dot(vector, previous_vector))

                if (
                    question_type == "MCQ"
                    and previous_question.get("question_type") == "MCQ"
                ):
                    current_answer = get_mcq_answer(question)
                    previous_answer = get_mcq_answer(previous_question)

                    if current_answer and previous_answer:
                        duplicate = (
                            similarity >= MCQ_ANSWER_AWARE_THRESHOLD
                            and normalize_question(current_answer)
                            == normalize_question(previous_answer)
                        )

                        if duplicate:
                            break

                        continue

                threshold = similarity_threshold(
                    text,
                    previous_text,
                )

                if similarity >= threshold:
                    duplicate = True
                    break

            if not duplicate:
                for previous, previous_vector, previous_answer in zip(
                    self.accepted_questions,
                    self.accepted_vectors,
                    self.accepted_answer_vectors,
                ):
                    score = None

                    if answer_vector is not None and is_true_statement(previous):
                        score = float(np.dot(answer_vector, previous_vector))

                    elif previous_answer is not None and is_true_statement(question):
                        score = float(np.dot(previous_answer, vector))

                    if score is not None and score >= CROSS_TYPE_ANSWER_THRESHOLD:
                        duplicate = True
                        break

            if duplicate:
                continue

            self.seen.add(normalized)
            self.accepted_texts.append(text)
            self.accepted_vectors.append(vector)
            self.accepted_questions.append(question)
            self.accepted_answer_vectors.append(answer_vector)
            accepted.append(question)

            if remaining is not None:
                remaining[question_type] -= 1

        return accepted
