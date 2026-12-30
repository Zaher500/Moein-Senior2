from django.core.cache import cache
from django.http import JsonResponse


class PasswordResetRateLimitMiddleware:

    LIMITS = {
        "/api/forgot-password/": 20,
        "/api/reset-password/": 30,
    }

    WINDOW_SECONDS = 15 * 60

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        limit = self.LIMITS.get(request.path)

        if request.method != "POST" or limit is None:
            return self.get_response(request)

        ip = request.META.get("REMOTE_ADDR") or "unknown"
        key = f"password-reset-rate:{request.path}:{ip}"

        for _ in range(2):
            if cache.add(key, 1, timeout=self.WINDOW_SECONDS):
                count = 1
                break

            try:
                count = cache.incr(key)
                break

            except ValueError:
                continue

        else:
            return JsonResponse(
                {"error": "Rate limiting unavailable"},
                status=503,
            )

        if count > limit:
            return JsonResponse(
                {"error": "Too many requests. Please try again later."},
                status=429,
            )

        return self.get_response(request)