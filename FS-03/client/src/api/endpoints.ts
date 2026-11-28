import { api, uploadFile } from "./client";
import type {
  AttemptResult,
  CertificateDownload,
  CertificateInfo,
  CertificateVerification,
  CheckoutStart,
  RazorpayPaymentResult,
  RevenueReport,
  AdminCourseRow,
  AdminPayoutRow,
  InstructorPayoutTotals,
  PayoutRow,
  PayoutTotals,
  Category,
  CompleteResult,
  CourseDetail,
  CourseFields,
  CourseCard,
  CourseTree,
  InstructorCourseRow,
  LiveJoin,
  LiveSession,
  InstructorQuiz,
  LessonContent,
  LessonType,
  MyEnrollment,
  Paged,
  PlayerCourse,
  QuizAttempt,
  QuizQuestionInput,
  ReviewCourse,
  ReviewQueueRow,
  Role,
  StudentQuiz,
  TreeLesson,
  TreeSection,
  UploadTicket,
  User,
  VideoAssetInfo,
} from "./types";

const enc = encodeURIComponent;

// --- Auth ---
export const auth = {
  session: () => api<{ user: User | null }>("/api/auth/session"),
  login: (body: { email: string; password: string }) => api<User>("/api/auth/login", { method: "POST", body }),
  register: (body: { email: string; name: string; password: string; role: Exclude<Role, "ADMIN"> }) =>
    api<User>("/api/auth/register", { method: "POST", body }),
  logout: () => api<void>("/api/auth/logout", { method: "POST" }),
};

// --- Public catalog ---
export interface CatalogParams {
  search?: string;
  category?: string;
  level?: string;
  free?: string;
  sort?: string;
  page?: number;
}

export const catalog = {
  search: (params: CatalogParams) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== "") qs.set(key, String(value));
    }
    return api<Paged<CourseCard>>(`/api/courses?${qs}`);
  },
  categories: () => api<{ data: Category[] }>("/api/courses/categories").then((r) => r.data),
  detail: (slug: string) => api<CourseDetail>(`/api/courses/${enc(slug)}`),
  enroll: (courseId: string) => api<{ id: string }>(`/api/courses/${courseId}/enroll`, { method: "POST" }),
  /** Creates the Razorpay order for a paid course. */
  checkout: (courseId: string) => api<CheckoutStart>(`/api/courses/${courseId}/checkout`, { method: "POST" }),
  /** Sends the signed Checkout result; the server verifies it and enrolls the student. */
  confirmCheckout: (courseId: string, body: RazorpayPaymentResult) =>
    api<{ enrolled: true; courseId: string }>(`/api/courses/${courseId}/checkout/confirm`, { method: "POST", body }),
};

// --- Certificates ---
export const certificates = {
  mine: (courseId: string) => api<{ certificate: CertificateInfo | null }>(`/api/learn/courses/${courseId}/certificate`).then((r) => r.certificate),
  download: (certificateId: string) => api<CertificateDownload>(`/api/certificates/${certificateId}/download`),
  verify: (code: string) => api<CertificateVerification>(`/api/certificates/verify/${enc(code)}`),
};

// --- Revenue ---
export const revenue = {
  instructor: () => api<RevenueReport>("/api/instructor/revenue"),
  platform: () => api<RevenueReport>("/api/admin/revenue"),
  /** The instructor's own payout history (read-only). */
  payouts: () => api<{ totals: PayoutTotals; data: PayoutRow[] }>("/api/instructor/payouts"),
};

// --- Learning ---
export const learn = {
  enrollments: () => api<{ data: MyEnrollment[] }>("/api/learn/enrollments").then((r) => r.data),
  player: (courseId: string) => api<PlayerCourse>(`/api/learn/courses/${courseId}`),
  lesson: (lessonId: string) => api<LessonContent>(`/api/lessons/${lessonId}`),
  savePosition: (lessonId: string, positionSeconds: number) =>
    api<{ videoPositionSeconds: number }>(`/api/lessons/${lessonId}/progress`, { method: "PUT", body: { positionSeconds } }),
  complete: (lessonId: string) => api<CompleteResult>(`/api/lessons/${lessonId}/complete`, { method: "POST" }),
  quiz: (lessonId: string) => api<StudentQuiz>(`/api/lessons/${lessonId}/quiz`),
  attempts: (lessonId: string) => api<{ data: QuizAttempt[] }>(`/api/lessons/${lessonId}/quiz/attempts`).then((r) => r.data),
  submitAttempt: (lessonId: string, answers: { questionId: string; optionIds: string[] }[]) =>
    api<AttemptResult>(`/api/lessons/${lessonId}/quiz/attempts`, { method: "POST", body: { answers } }),
};

// --- Live classes ---
export const live = {
  /** Upcoming and live sessions of one course. */
  forCourse: (courseId: string) => api<{ data: LiveSession[] }>(`/api/learn/courses/${courseId}/live-sessions`).then((r) => r.data),
  /** Upcoming and live sessions across the student's courses. */
  mine: () => api<{ data: LiveSession[] }>("/api/learn/live-sessions").then((r) => r.data),
  join: (sessionId: string) => api<LiveJoin>(`/api/live-sessions/${sessionId}/token`, { method: "POST" }),
};

// --- Instructor ---
export const instructor = {
  courses: () => api<{ data: InstructorCourseRow[] }>("/api/instructor/courses").then((r) => r.data),
  createCourse: (body: CourseFields) => api<{ id: string }>("/api/instructor/courses", { method: "POST", body }),
  course: (courseId: string) => api<CourseTree>(`/api/instructor/courses/${courseId}`),
  updateCourse: (courseId: string, body: Partial<CourseFields>) =>
    api<CourseTree>(`/api/instructor/courses/${courseId}`, { method: "PATCH", body }),
  deleteCourse: (courseId: string) => api<void>(`/api/instructor/courses/${courseId}`, { method: "DELETE" }),
  submit: (courseId: string) => api<CourseTree>(`/api/instructor/courses/${courseId}/submit`, { method: "POST" }),

  addSection: (courseId: string, title: string) =>
    api<TreeSection>(`/api/instructor/courses/${courseId}/sections`, { method: "POST", body: { title } }),
  renameSection: (sectionId: string, title: string) =>
    api<TreeSection>(`/api/instructor/sections/${sectionId}`, { method: "PATCH", body: { title } }),
  deleteSection: (sectionId: string) => api<void>(`/api/instructor/sections/${sectionId}`, { method: "DELETE" }),
  reorderSections: (courseId: string, sectionIds: string[]) =>
    api<unknown>(`/api/instructor/courses/${courseId}/sections/order`, { method: "PUT", body: { sectionIds } }),

  addLesson: (sectionId: string, body: { title: string; type: LessonType }) =>
    api<TreeLesson>(`/api/instructor/sections/${sectionId}/lessons`, { method: "POST", body }),
  updateLesson: (lessonId: string, body: { title?: string; textContent?: string | null; durationSeconds?: number | null }) =>
    api<TreeLesson>(`/api/instructor/lessons/${lessonId}`, { method: "PATCH", body }),
  deleteLesson: (lessonId: string) => api<void>(`/api/instructor/lessons/${lessonId}`, { method: "DELETE" }),
  reorderLessons: (sectionId: string, lessonIds: string[]) =>
    api<unknown>(`/api/instructor/sections/${sectionId}/lessons/order`, { method: "PUT", body: { lessonIds } }),

  quiz: (lessonId: string) => api<InstructorQuiz>(`/api/instructor/lessons/${lessonId}/quiz`),
  saveQuiz: (lessonId: string, body: { passingScore: number; questions: QuizQuestionInput[] }) =>
    api<InstructorQuiz>(`/api/instructor/lessons/${lessonId}/quiz`, { method: "PUT", body }),

  /**
   * Register the upload, send the bytes to the returned target (the API, or S3 directly),
   * then, for direct uploads, ask the API to verify the stored file.
   */
  uploadVideo: async (
    lessonId: string,
    file: File,
    onProgress: (fraction: number) => void,
    signal?: AbortSignal,
    onVerifying?: () => void,
  ) => {
    const ticket = await api<UploadTicket>(`/api/instructor/lessons/${lessonId}/video`, {
      method: "POST",
      body: { fileName: file.name, mimeType: file.type, sizeBytes: file.size },
      signal,
    });
    const sent = await uploadFile<VideoAssetInfo | null>(ticket.upload, file, onProgress, signal);
    if (!ticket.upload.completeUrl) return sent as VideoAssetInfo;
    onVerifying?.();
    return api<VideoAssetInfo>(ticket.upload.completeUrl, { method: "POST", signal });
  },
  liveSessions: (courseId: string) => api<{ data: LiveSession[] }>(`/api/instructor/courses/${courseId}/live-sessions`).then((r) => r.data),
  scheduleLive: (courseId: string, body: { title: string; scheduledAt: string }) =>
    api<LiveSession>(`/api/instructor/courses/${courseId}/live-sessions`, { method: "POST", body }),
  startLive: (sessionId: string) => api<LiveSession>(`/api/instructor/live-sessions/${sessionId}/start`, { method: "POST" }),
  endLive: (sessionId: string) => api<LiveSession>(`/api/instructor/live-sessions/${sessionId}/end`, { method: "POST" }),
  cancelLive: (sessionId: string) => api<void>(`/api/instructor/live-sessions/${sessionId}`, { method: "DELETE" }),
  /** Queues another round of transcoding for a video whose processing FAILED. */
  retryTranscode: (assetId: string) =>
    api<{ id: string; status: "UPLOADED"; queued: boolean }>(`/api/instructor/videos/${assetId}/retry`, { method: "POST" }),
};

// --- Admin ---
export const admin = {
  queue: () => api<{ data: ReviewQueueRow[] }>("/api/admin/courses?status=PENDING_REVIEW").then((r) => r.data),
  course: (courseId: string) => api<ReviewCourse>(`/api/admin/courses/${courseId}`),
  approve: (courseId: string) => api<unknown>(`/api/admin/courses/${courseId}/approve`, { method: "POST" }),
  reject: (courseId: string, reason: string) =>
    api<unknown>(`/api/admin/courses/${courseId}/reject`, { method: "POST", body: { reason } }),
  payouts: () =>
    api<{ totals: PayoutTotals; instructors: InstructorPayoutTotals[]; data: AdminPayoutRow[] }>("/api/admin/payouts"),
  holdPayout: (id: string, note?: string) => api<unknown>(`/api/admin/payouts/${id}/hold`, { method: "POST", body: { note } }),
  releasePayout: (id: string) => api<unknown>(`/api/admin/payouts/${id}/release`, { method: "POST", body: {} }),
  payPayout: (id: string, body: { reference: string; note?: string }) =>
    api<unknown>(`/api/admin/payouts/${id}/pay`, { method: "POST", body }),
  courses: (search: string) =>
    api<{ data: AdminCourseRow[] }>(`/api/admin/manage/courses${search ? `?search=${encodeURIComponent(search)}` : ""}`).then((r) => r.data),
  editCourse: (id: string, body: { title?: string; description?: string; category?: string; priceCents?: number }) =>
    api<unknown>(`/api/admin/manage/courses/${id}`, { method: "PATCH", body }),
  deleteCourse: (id: string) => api<{ result: "deleted" | "archived" }>(`/api/admin/manage/courses/${id}`, { method: "DELETE" }),
};
