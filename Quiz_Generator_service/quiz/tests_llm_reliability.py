from unittest.mock import patch, Mock

import httpx
from django.test import SimpleTestCase, override_settings
from openai import APITimeoutError

from quiz.services.llm_client import call_hf_llm
from quiz.services.generation_errors import ModelTimeoutError


@override_settings(
    QUIZ_LLM_TIMEOUT=180,
    QUIZ_LLM_MAX_RETRIES=0,
)
class LLMReliabilityTests(SimpleTestCase):

    def setUp(self):
        env_patcher = patch.dict(
            "os.environ",
            {
                "HF_TOKEN": "test-token",
                "HF_MODEL": "test-model",
            },
        )
        env_patcher.start()
        self.addCleanup(env_patcher.stop)

        client_patcher = patch(
            "quiz.services.llm_client.OpenAI"
        )
        self.mock_openai = client_patcher.start()
        self.addCleanup(client_patcher.stop)

        self.context = self.mock_openai.return_value
        self.client = self.context.__enter__.return_value
        self.create = self.client.chat.completions.create

        response = Mock()
        response.choices = [
            Mock(message=Mock(content='{"questions": []}'))
        ]
        self.create.return_value = response

    def test_timeout_configuration(self):
        call_hf_llm("Test prompt")

        self.mock_openai.assert_called_once_with(
            base_url="https://router.huggingface.co/v1",
            api_key="test-token",
            timeout=180,
            max_retries=0,
        )

    def test_success_preserves_response_and_parameters(self):
        result = call_hf_llm(
            "Test prompt",
            temperature=0.7,
        )

        self.assertEqual(result, '{"questions": []}')
        self.create.assert_called_once()

        kwargs = self.create.call_args.kwargs

        self.assertEqual(kwargs["model"], "test-model")
        self.assertEqual(kwargs["temperature"], 0.7)
        self.assertEqual(
            kwargs["messages"][-1],
            {"role": "user", "content": "Test prompt"},
        )

    def test_timeout_is_classified_without_application_retry(self):
        self.create.side_effect = APITimeoutError(
            request=httpx.Request(
                "POST",
                "https://example.invalid",
            )
        )

        with self.assertRaises(ModelTimeoutError) as error:
            call_hf_llm("Test prompt")

        self.assertEqual(error.exception.error_code, "timed_out")
        self.assertEqual(
            error.exception.public_message,
            "Quiz generation timed out.",
        )
        self.assertIsInstance(
            error.exception.__cause__,
            APITimeoutError,
        )

        self.create.assert_called_once()

    def test_client_closed_after_success(self):
        call_hf_llm("Test prompt")
        self.context.__exit__.assert_called_once()

    def test_client_closed_after_timeout(self):
        self.create.side_effect = APITimeoutError(
            request=httpx.Request(
                "POST",
                "https://example.invalid",
            )
        )

        with self.assertRaises(ModelTimeoutError):
            call_hf_llm("Test prompt")

        self.context.__exit__.assert_called_once()

    @override_settings(
        QUIZ_LLM_TIMEOUT=60,
        QUIZ_LLM_MAX_RETRIES=1,
    )
    def test_configuration_can_be_overridden(self):
        call_hf_llm("Test prompt")

        kwargs = self.mock_openai.call_args.kwargs

        self.assertEqual(kwargs["timeout"], 60)
        self.assertEqual(kwargs["max_retries"], 1)
