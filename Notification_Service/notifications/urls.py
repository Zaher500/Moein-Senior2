from django.urls import path
from .views import SendOTPEmailAPIView
from .views import UserNotificationsAPIView, MarkNotificationReadAPIView #AYO
from .views import FailedOTPListAPIView

urlpatterns = [
    path("send-otp/", SendOTPEmailAPIView.as_view()),

    path("user-notifications/", UserNotificationsAPIView.as_view()),  #AYO
    path("mark-as-read/", MarkNotificationReadAPIView.as_view()),   #AYO
    path("failed-otps/",FailedOTPListAPIView.as_view(),name="failed-otp-list",),
]
