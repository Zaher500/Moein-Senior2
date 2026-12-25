from django.urls import path
from . import views

urlpatterns = [
    path(
        'attempts/<uuid:attempt_id>/result/',
        views.quiz_attempt_result_view,
        name='quiz_attempt_result'
    ),

    # Generation Endpoints
    path('generate/file/', views.generate_from_file_view, name='generate_file'),
    path('generate/existing/', views.generate_from_existing_view, name='generate_existing'),
    path('generate/scope/', views.generate_from_scope_view, name='generate_scope'),
    path('generate/exam/', views.generate_exam_view, name='generate_exam'),
    
    # Quiz Management / Retrieval
    path('mine/', views.student_quiz_list_view, name='student_quiz_list'),
    path('progress/', views.learning_progress_view, name='learning_progress'),
    path('review-topics/', views.review_topics_view, name='review_topics'),
    path('lecture/<uuid:lecture_id>/', views.quiz_by_lecture_view, name='quiz_by_lecture'),
    path('<uuid:quiz_id>/status/', views.quiz_status_view, name='quiz_status'),
    path(
        '<uuid:quiz_id>/attempts/start/',
        views.quiz_attempt_start_view,
        name='quiz_attempt_start'
    ),
    path(
        'attempts/<uuid:attempt_id>/answer/',
        views.quiz_attempt_answer_view,
        name='quiz_attempt_answer'
    ),
    path(
        'attempts/in-progress/',
        views.in_progress_attempts_view,
        name='quiz_in_progress_attempts'
    ),
    path('<uuid:quiz_id>/submit/', views.quiz_submit_view, name='quiz_submit'),
    path('<uuid:quiz_id>/', views.quiz_detail_view, name='quiz_detail'),
]
