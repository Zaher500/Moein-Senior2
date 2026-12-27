
# Quiz Semantic Deduplication Setup

## Model

- Model: BAAI/bge-m3
- Local embedding inference.
- No dependency on the RAG Service.

## Install dependencies

Run inside the Quiz Generator virtual environment.

For CPU-only environments, install the CPU build of PyTorch first:

    python -m pip install torch==2.11.0 --index-url https://download.pytorch.org/whl/cpu

For GPU environments, install a compatible PyTorch CUDA build
according to the available hardware and drivers.

Then install the service dependencies:

    python -m pip install -r requirements.txt
    python -m pip check

## Prepare BGE-M3

Download the model before starting the service:

    python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('BAAI/bge-m3', device='cpu')"

The service uses local_files_only=True during inference.

## Optional environment variables

QUIZ_EMBEDDING_CACHE_DIR:
    Custom Hugging Face model cache directory.
    Prepare the model in the same directory when configured.

QUIZ_EMBEDDING_DEVICE:
    cpu or cuda.
    Defaults to CUDA when available, otherwise CPU.

## Runtime behavior

- Lazy model loading once per process.
- Thread-safe model loading and encoding.
- Maximum sequence length: 256.
- Embedding batch size: 4.
- Legacy English question threshold: 0.80.
- Legacy Arabic question threshold: 0.67.
- MCQ-to-MCQ answer-aware threshold: 0.67.
- MCQ-to-MCQ filtering requires normalized exact answer equality
  when both answers are usable.
- Generic or unusable answers fall back to legacy thresholds.
- Exact question matching remains enabled.
- Cross-type answer threshold: 0.80.
- Maximum generation attempts: 3 per generate_quiz invocation.
- Multi-lecture exams share deduplication state across lectures.
- Regular quizzes may return fewer questions than requested.
- Multi-lecture exams require the complete requested distribution.
- Each worker process loads its own model instance.

## Failure handling

Semantic deduplication uses a fail-closed policy.

When semantic filtering is required, model loading failures,
encoding failures, or invalid embeddings raise
EmbeddingGenerationError.

The existing public API error code remains generation_failed.

The service does not silently bypass semantic filtering.

## Deployment considerations

- Model files must not be committed to Git.
- Prepare the model cache before starting the service.
- Ensure sufficient RAM or GPU memory.
- Question generation still requires the configured LLM provider.
- Validate dependency installation and model inference on the
  target environment before deployment.


## Semantic duplication evaluation

The local No-RAG benchmark contained:

- 15 primary runs.
- 510 requested questions.
- 387 extracted raw questions.
- 362 structurally accepted questions.
- 25 structurally rejected questions.
- 6,100 within-run question pairs.
- 190 stratified, LLM-assisted annotated pairs.
- 189 evaluated pairs after excluding one uncertain pair.
- 5 labeled duplicate pairs.

| Method | TP | FP | FN | TN | Precision | Recall | F1 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Stem-only baseline | 3 | 11 | 2 | 173 | 21.43% | 60.00% | 31.58% |
| Stem 0.80 + exact answer | 3 | 0 | 2 | 184 | 100.00% | 60.00% | 75.00% |
| Stem 0.80 + semantic answer | 3 | 0 | 2 | 184 | 100.00% | 60.00% | 75.00% |
| Stem 0.67 + semantic answer | 5 | 1 | 0 | 183 | 83.33% | 100.00% | 90.91% |
| Stem 0.67 + exact answer | 5 | 1 | 0 | 183 | 83.33% | 100.00% | 90.91% |

The semantic answer threshold was 0.85.

The selected MCQ rule uses exact normalized answer matching
because it achieved the same observed results without requiring
semantic answer comparisons between MCQ questions.

Existing cross-type answer embeddings remain enabled.

### Evaluation limitations

- Results are exploratory and based on the same annotated sample
  used to select the threshold.
- Annotation was LLM-assisted, not independently human-validated.
- Only five positive duplicate pairs were present.
- The evaluated sample was English.
- Arabic generalization has not been independently established.
- Exact answer matching may miss semantically equivalent answers
  expressed using different wording.
- Identical answers do not necessarily imply identical knowledge.
- Pair-level classification metrics do not establish end-to-end
  question removal or generation quality.
- The local raw count of 387 differs from an earlier archive audit
  of 390. These results refer only to the local dataset.
- No independent held-out evaluation is claimed.

## Regression verification

Final local Django test suite:

- Baseline: 250 tests.
- Final: 292 tests.
- Passed: 291.
- Skipped: 1.
- Failures: 0.
- Errors: 0.
- Django system check: 0 issues.
- Execution time: 25.623 seconds.

Local BGE-M3 inference was also verified on CPU and CUDA.
A clean Python environment dependency installation was verified
before the final MCQ rule modification.

Live frontend integration and target deployment validation
remain separate verification activities.
