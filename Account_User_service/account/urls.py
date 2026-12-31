from django.urls import path
from . import views
from .views import register_initiate  #A
from .views import verify_otp  #A
from .views import resend_otp
from .internal_admin_views import authorize_admin_internal
from .internal_token_views import validate_token_internal
from .admin_views import (create_admin,list_admins, reactivate_admin,update_admin_permissions,edit_admin,deactivate_admin,
)
from .student_management_views import (list_students,get_student_details,deactivate_student,reactivate_student,)
from .audit_views import list_audit_logs
from .student_upload_audit_views import (create_student_upload_audit_log,list_student_upload_audit_logs,)

from .google_views import google_login

from .password_reset_views import forgot_password, reset_password

from .internal_course_audit_views import (create_internal_course_audit_log,)

urlpatterns = [
    # path('signup/', views.signup, name='signup'),
    path('login/', views.login, name='login'),
    path('google-login/', google_login, name='google-login'),
    path('delete/', views.delete_account, name='delete-account'),
    path('edit/', views.edit_account, name='edit-account'),
    path('decode-token/', views.decode_token_contents, name='decode-token'),
    path('check-student/<uuid:student_id>/', views.check_student_exists, name='check-student'),
    path('check-user/<uuid:user_id>/', views.check_user_exists, name='check-user'),
    path('me/', views.get_current_user, name='current-user'),
    path('signup/', register_initiate),   #A
    path('verify-otp/', verify_otp),  #A
    path('resend-otp/', resend_otp),  #A
    path('admin/change-password/', views.change_admin_password, name='change_admin_password'),  #admin
    path('internal/admin/authorize/', authorize_admin_internal, name='internal-admin-authorize',),
    path("internal/token/validate/", validate_token_internal, name="internal-token-validate",),
    path('admin/create/', create_admin, name='create-admin',),
    path("admin/list/", list_admins, name="list-admins",),
    path("admin/<uuid:admin_id>/permissions/",update_admin_permissions,name="update-admin-permissions",),
    path("admin/<uuid:admin_id>/edit/",edit_admin,name="edit-admin",),
    path("admin/<uuid:admin_id>/deactivate/",deactivate_admin,name="deactivate-admin",),
    path("admin/students/", list_students, name="list-students"),
    path("admin/students/<uuid:student_id>/", get_student_details, name="student-details"),
    path("admin/students/<uuid:student_id>/deactivate/",deactivate_student,name="deactivate-student",),
    path("admin/students/<uuid:student_id>/reactivate/",reactivate_student,name="reactivate-student",),
    path("admin/<uuid:admin_id>/reactivate/",reactivate_admin,name="reactivate-admin",),
    path("admin/audit-logs/",list_audit_logs,name="list-audit-logs",),
    path("internal/student-upload-audit-logs/", create_student_upload_audit_log, name="create-student-upload-audit-log"),
    path("admin/student-upload-audit-logs/", list_student_upload_audit_logs, name="list-student-upload-audit-logs"),
    path("forgot-password/",forgot_password,name="forgot-password",),
    path("reset-password/", reset_password, name="reset-password"),
    path("internal/admin/course-audit-logs/",create_internal_course_audit_log,name="internal-course-audit-logs",),
]
