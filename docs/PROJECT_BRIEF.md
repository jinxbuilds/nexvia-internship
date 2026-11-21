# Project Brief (verbatim — do not edit)

```
**FS-04Project #1 of 2**

### **Multi-Tenant SaaS Project Management Platform**

**Assigned**

**Assigned**

**Specialization Track**

**Full-Stack Development**

**Batch Start Date**

**30 October 2026**

**Project Deadline**

**30 November 2026**

**Estimated Effort**

**14 Days**

#### **About the Project**

A Jira-like product where each company gets its own isolated workspace with boards, sprints, and billing.

#### **Tools & Technologies Needed**

**ReactTypeScriptNode.jsExpressPostgreSQLPrismaVitestDocker**

#### **Detailed Project Instructions & Milestones**

**1**Choose a tenant isolation strategy (shared schema with tenant_id is simplest). Design models: workspace, project, board, issue, sprint.

**2**Build the REST API with Django REST Framework and permissions per role.

**3**Build a drag-and-drop Kanban board in React.

**4**Add custom workflows, comments, attachments, and an audit log.

**5**Add webhooks and background jobs (notifications, reports) with Celery.

**6**Integrate Stripe Billing in test mode for subscription plans and limits.

**7**Containerize with Docker and add a GitHub Actions pipeline that tests and deploys.

#### **Datasets & Recommended Project Resources**

- No dataset required
- Optional seed data: Public Jira Dataset (Montgomery et al., 2022)
- GitHub Issues datasets (Kaggle)
- Apache JIRA issue exports
- fake users and issues generated with Faker.

#### **Submission Deliverables & Evaluation Criteria**

- Working demo (deployed or screen-recorded)
- GitHub repository with clean commits, README, and setup instructions
- Architecture diagram and data or API documentation
- Test results and, where relevant, performance or accuracy numbers
- 10-minute final presentation covering problem, design, challenges, results, and next steps
- Individual reflection from each intern on what they learned and what they owned

**FS-03Project #2 of 2**

### **Learning Management System with Live Classes**

**Assigned**

**Specialization Track**

**Full-Stack Development**

**Batch Start Date**

**30 October 2026**

**Project Deadline**

**30 November 2026**

**Estimated Effort**

**14 Days**

#### **About the Project**

A full online school: courses, video lessons, live classes, quizzes, certificates, and instructor earnings.

#### **Tools & Technologies Needed**

**ReactTypeScriptNode.jsExpressPostgreSQLPrismaChart.jsDocker**

#### **Detailed Project Instructions & Milestones**

**1**Define roles (student, instructor, admin) and design the course, lesson, and enrollment schema.

**2**Build course creation and video upload. Use FFmpeg in a BullMQ background job to convert videos to streaming formats.

**3**Deliver video through CloudFront.

**4**Build quizzes with auto-grading and progress tracking.

**5**Add live classes using WebRTC (or a library such as LiveKit) with chat.

**6**Generate PDF certificates on course completion.

**7**Build an instructor revenue dashboard and payment integration (test mode).

#### **Datasets & Recommended Project Resources**

- No dataset required
- Optional seed content: Coursera Courses and Udemy Courses (Kaggle) for course catalog data
- Big Buck Bunny and Sintel (Blender open movies) and Pexels free stock videos for lesson videos.

#### **Submission Deliverables & Evaluation Criteria**

- Working demo (deployed or screen-recorded)
- GitHub repository with clean commits, README, and setup instructions
- Architecture diagram and data or API documentation
- Test results and, where relevant, performance or accuracy numbers
- 10-minute final presentation covering problem, design, challenges, results, and next steps
- Individual reflection from each intern on what they learned and what they owned

### **Final Project Submission (GitHub Repository)**

Submit your public GitHub repository containing the complete codebase, documentation, and deliverables for both allotted projects.

**Mandatory Submission Instructions:**

1. **Public Repository:** Ensure your GitHub repository visibility is set to **Public** so the technical evaluation team can inspect your source code and commit history.
2. **Project Structure:** Organize your repository with clear subfolders or branches (e.g. `FS-04` and `FS-03`) with your complete source code, tests, and screenshots.
3. **Documentation:** Include a comprehensive `README.md` with architecture details, installation/run steps, and feature breakdown.
4. **Important:** You can only submit your repository URL once. Once submitted, deliverables are locked and sent to the technical evaluation team.

**GitHub Repository URL ***

**Live Deployment URL (Vercel / Netlify / Render)**

**Google Drive Folder URL (Optional / Supporting Docs)**

**Notes / Summary for Reviewer (Optional)**

Please ensure access permissions are public before submitting. Single submission only.
```
