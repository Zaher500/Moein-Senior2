"""Gate for the fake Claude provider used by local load tests (loadtest/fake_claude.py).

It is on only when CLAUDE_FAKE_PROVIDER is True, which only core/settings_loadtest.py
sets. If the flag is ever True under any other settings module, the client
factories refuse to run instead of silently answering students with fake text.
"""
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

LOADTEST_SETTINGS_MODULE = "core.settings_loadtest"


def fake_provider_enabled() -> bool:
    if not settings.CLAUDE_FAKE_PROVIDER:
        return False
    if settings.SETTINGS_MODULE != LOADTEST_SETTINGS_MODULE:
        raise ImproperlyConfigured(
            f"CLAUDE_FAKE_PROVIDER is allowed only with {LOADTEST_SETTINGS_MODULE}"
        )
    return True


# The fake client; imported here only, so normal runs never load the module.
def fake_client(timeout: float):
    from loadtest.fake_claude import FakeAnthropic

    return FakeAnthropic(timeout=timeout)
