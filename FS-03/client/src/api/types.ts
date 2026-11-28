// Shapes of the FS-03 API responses used by the client.

export type Role = "STUDENT" | "INSTRUCTOR" | "ADMIN";
export type CourseStatus = "DRAFT" | "PENDING_REVIEW" | "PUBLISHED" | "REJECTED";
export type CourseLevel = "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
export type LessonType = "VIDEO" | "QUIZ" | "TEXT";
export type QuestionType = "SINGLE" | "MULTIPLE" | "TRUE_FALSE";
export type VideoStatus = "AWAITING_UPLOAD" | "UPLOADED" | "PROCESSING" | "READY" | "FAILED";
export type ViewerKind = "ADMIN" | "OWNER" | "ENROLLED";

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
}

export interface Paged<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PersonRef {
  id: string;
  name: string;
}

export interface CourseCard {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  category: string;
  level: CourseLevel;
  priceCents: number;
  currency: string;
  publishedAt: string | null;
  instructor: PersonRef;
  _count: { enrollments: number };
}

export interface OutlineLesson {
  id: string;
  title: string;
  type: LessonType;
  position: number;
  durationSeconds: number | null;
}

export interface CourseDetail extends CourseCard {
  description: string;
  sections: { id: string; title: string; position: number; lessons: OutlineLesson[] }[];
  viewer: { enrolled: boolean; isInstructor: boolean } | null;
}

export interface Category {
  category: string;
  courses: number;
}

export interface CourseProgress {
  completedLessons: number;
  totalLessons: number;
  percent: number;
}

export interface CertificateInfo {
  id: string;
  code: string;
  issuedAt: string;
  /** False while the PDF is still being generated. */
  ready: boolean;
}

export interface MyEnrollment {
  id: string;
  createdAt: string;
  certificate: CertificateInfo | null;
  course: Pick<CourseCard, "id" | "slug" | "title" | "subtitle" | "category" | "level" | "instructor">;
  progress: CourseProgress;
  resumeLessonId: string | null;
}

export interface PlayerLesson extends OutlineLesson {
  completedAt: string | null;
  videoPositionSeconds: number;
}

export interface PlayerCourse {
  id: string;
  slug: string;
  title: string;
  status: CourseStatus;
  instructor: PersonRef;
  viewer: ViewerKind;
  sections: { id: string; title: string; position: number; lessons: PlayerLesson[] }[];
  progress: CourseProgress | null;
}

export interface LessonContent {
  id: string;
  title: string;
  type: LessonType;
  durationSeconds: number | null;
  textContent: string | null;
  section: { id: string; title: string };
  course: { id: string; slug: string; title: string };
  viewer: ViewerKind;
  /**
   * streamUrl plays the original upload; hlsUrl (only once READY) is the HLS master playlist.
   * Both are API paths (local storage) or short-lived CloudFront URLs that expire at streamExpiresAt.
   */
  video: {
    status: VideoStatus | null;
    mimeType: string | null;
    streamUrl: string | null;
    streamExpiresAt: string | null;
    hlsUrl: string | null;
  } | null;
  quiz: { id: string; passingScore: number; questionCount: number } | null;
  progress: { completedAt: string | null; videoPositionSeconds: number };
}

export interface QuizAttempt {
  id: string;
  score: number;
  correctCount: number;
  totalQuestions: number;
  passed: boolean;
  createdAt: string;
}

export interface StudentQuiz {
  id: string;
  lessonId: string;
  passingScore: number;
  questions: { id: string; type: QuestionType; prompt: string; position: number; options: { id: string; text: string; position: number }[] }[];
  bestAttempt: QuizAttempt | null;
}

export interface AttemptResult extends QuizAttempt {
  passingScore: number;
  lessonCompleted: boolean;
  courseProgress: CourseProgress;
}

export interface CompleteResult {
  lessonId: string;
  completedAt: string;
  courseProgress: CourseProgress;
}

export interface InstructorCourseRow {
  id: string;
  slug: string;
  title: string;
  status: CourseStatus;
  priceCents: number;
  rejectionReason: string | null;
  updatedAt: string;
  _count: { sections: number; enrollments: number };
}

export interface CourseFields {
  title: string;
  subtitle: string | null;
  description: string;
  category: string;
  level: CourseLevel;
  priceCents: number;
}

export interface VideoAssetInfo {
  id: string;
  status: VideoStatus;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
  uploadedAt: string | null;
  /** Measured during transcoding. */
  durationSeconds: number | null;
  /** Why the last transcoding attempt failed (final once status is FAILED). */
  failureReason: string | null;
  readyAt: string | null;
}

export interface TreeLesson {
  id: string;
  title: string;
  type: LessonType;
  position: number;
  textContent: string | null;
  durationSeconds: number | null;
  video: VideoAssetInfo | null;
  quiz: { id: string; passingScore: number; _count: { questions: number } } | null;
}

export interface TreeSection {
  id: string;
  title: string;
  position: number;
  lessons: TreeLesson[];
}

export interface CourseTree extends CourseFields {
  id: string;
  slug: string;
  status: CourseStatus;
  rejectionReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  publishedAt: string | null;
  instructor: PersonRef;
  _count: { enrollments: number };
  sections: TreeSection[];
}

export interface QuizOptionInput {
  text: string;
  isCorrect: boolean;
}

export interface QuizQuestionInput {
  type: QuestionType;
  prompt: string;
  options: QuizOptionInput[];
}

export interface InstructorQuiz {
  id: string;
  passingScore: number;
  questions: { id: string; type: QuestionType; prompt: string; options: (QuizOptionInput & { id: string })[] }[];
}

export interface UploadTicket {
  asset: VideoAssetInfo;
  /** completeUrl: POST here after the bytes are sent (direct-to-storage uploads); null when the PUT goes to the API. */
  upload: { method: string; url: string; headers: Record<string, string>; completeUrl: string | null };
}

export interface ReviewQueueRow {
  id: string;
  title: string;
  category: string;
  status: CourseStatus;
  submittedAt: string | null;
  instructor: PersonRef & { email: string };
  _count: { sections: number };
}

export interface ReviewCourse extends Omit<CourseTree, "sections"> {
  sections: (Omit<TreeSection, "lessons"> & {
    lessons: (Omit<TreeLesson, "quiz"> & { quiz: (InstructorQuiz & { passingScore: number }) | null })[];
  })[];
}

export interface CourseBlocker {
  message: string;
}

// --- Payments ---

/** What Razorpay Checkout needs to open for one course purchase. */
export interface CheckoutStart {
  keyId: string;
  orderId: string;
  /** Paise. */
  amount: number;
  currency: string;
  name: string;
  description: string;
  prefill: { name: string; email: string };
}

export interface RazorpayPaymentResult {
  orderId: string;
  paymentId: string;
  signature: string;
}

// --- Revenue ---

export interface RevenueMonth {
  /** YYYY-MM */
  month: string;
  sales: number;
  grossCents: number;
  platformFeeCents: number;
  instructorShareCents: number;
}

export interface RevenueCourse {
  courseId: string;
  title: string;
  sales: number;
  grossCents: number;
  platformFeeCents: number;
  instructorShareCents: number;
  enrollments: number;
  completed: number;
  /** Percent of enrolled students who finished every lesson. */
  completionRate: number;
}

export interface RevenueReport {
  currency: string;
  scope: "instructor" | "platform";
  totals: {
    sales: number;
    grossCents: number;
    platformFeeCents: number;
    instructorShareCents: number;
    enrollments: number;
    completed: number;
    completionRate: number;
  };
  payouts: PayoutTotals;
  byMonth: RevenueMonth[];
  byCourse: RevenueCourse[];
}

// --- Payouts (a ledger of manual payouts; no money moves through the app) ---

export type PayoutStatus = "PENDING" | "HELD" | "PAID";

export interface PayoutTotals {
  earnedCents: number;
  pendingCents: number;
  heldCents: number;
  paidCents: number;
}

export interface PayoutRow {
  id: string;
  amountCents: number;
  status: PayoutStatus;
  reference: string | null;
  note: string | null;
  paidAt: string | null;
  soldAt: string | null;
  updatedAt: string;
  course: { id: string; title: string };
  student: string;
}

export interface AdminPayoutRow extends PayoutRow {
  instructor: { id: string; name: string; email: string } | null;
  updatedBy: string | null;
}

export interface InstructorPayoutTotals extends PayoutTotals {
  instructorId: string;
  name: string;
  email: string;
}

export interface AdminCourseRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  priceCents: number;
  currency: string;
  status: CourseStatus;
  archivedAt: string | null;
  updatedAt: string;
  instructor: { id: string; name: string; email: string };
  enrollmentCount: number;
  paymentCount: number;
  deletable: boolean;
}

// --- Certificates ---

export interface CertificateDownload {
  url: string;
  expiresAt: string | null;
  fileName: string;
}

export interface CertificateVerification {
  valid: true;
  code: string;
  studentName: string;
  courseTitle: string;
  instructorName: string;
  issuedAt: string;
}

export type LiveSessionStatus = "SCHEDULED" | "LIVE" | "ENDED";

export interface LiveSession {
  id: string;
  title: string;
  scheduledAt: string;
  status: LiveSessionStatus;
  startedAt: string | null;
  endedAt: string | null;
  courseId: string;
  course: { id: string; slug: string; title: string };
}

/** Everything the room page needs to connect; the token's grants were fixed by the server. */
export interface LiveJoin {
  token: string;
  url: string;
  role: "INSTRUCTOR" | "STUDENT";
  title: string;
  courseId: string;
}
