# EduLife — Student OS

**Your Entire Student Life. One Intelligent Space.**

EduLife is a responsive, installable Student Operating System (PWA) designed to bring academic management and everyday student productivity into one unified workspace.

## Features

### 1. Dashboard
- Daily progress tracking
- Quick actions
- Upcoming classes
- Pending assignments
- Daily task checklist

### 2. Academic Management
- Add and manage subjects
- Subject codes and faculty details
- Semester organization
- Attendance tracking for individual subjects
- Custom attendance targets

### 3. Assignment Management
- Create and manage assignments
- Link assignments to subjects
- Set deadlines and priorities
- Track pending, completed and overdue assignments

### 4. Weekly Timetable
- Full-week and day views
- Add and manage classes
- Subject linking
- Classroom and faculty information
- Upcoming class indicators

### 5. Focus Mode
- Pomodoro-style focus timer
- Daily focus tracking

### 6. Tasks
- Create daily tasks
- Task categories
- Completion tracking
- Daily progress percentage

### 7. User Experience
- Stitch-inspired spatial design system
- Dark and light themes
- Responsive desktop and mobile layouts
- Installable Progressive Web App

## Technology Stack

| Technology | Purpose |
|---|---|
| HTML5 | Application structure |
| CSS3 | Responsive interface and styling |
| JavaScript ES Modules | Application logic |
| Firebase Authentication | User authentication |
| Cloud Firestore | Cloud data storage |
| Firebase Hosting | Web application hosting |
| PWA | Installable application experience |
| Google Stitch | UI design inspiration |

**Architecture:** Zero-build frontend application using vanilla JavaScript and Firebase SDK modules loaded through Google's CDN.

## Project Structure

```text
EduLife/
│
├── public/
│   ├── index.html
│   ├── app.js
│   ├── academics.js
│   ├── planning.js
│   ├── styles.css
│   ├── manifest.json
│   ├── icon.svg
│   └── sw.js
│
├── firebase.json
├── firestore.rules
├── .gitignore
├── README.md
└── SECURITY_AUDIT.md
```

## Getting Started

### Requirements
- Modern web browser
- Firebase project
- Python or another local static web server

### Run Locally

Open a terminal in the project root:

```bash
python -m http.server 8000 --directory public
```

Open:

```text
http://localhost:8000
```

### Firebase Configuration

1. Create a Firebase project.
2. Enable Email/Password authentication.
3. Create a Cloud Firestore database.
4. Configure the Firebase web application.
5. Update the Firebase configuration in the appropriate application JavaScript file.
6. Review the Firestore security rules before deployment.

### Deploy with Firebase

Install Firebase CLI:

```bash
npm install -g firebase-tools
```

Login:

```bash
firebase login
```

Deploy:

```bash
firebase deploy
```

The root `firebase.json` configures Firebase Hosting to serve the `public` directory.

## Security

- Firestore rules enforce user-specific data access.
- Unauthenticated users must not access protected user data.
- Do not expose Firebase Admin SDK credentials or service-account private keys.
- Firebase web configuration is client-side configuration, not a server secret.
- Restrict API keys appropriately.
- Review `SECURITY_AUDIT.md` before public deployment.
- Never use unrestricted Firestore rules such as `allow read, write: if true`.

## Current Development Status

| Module | Status |
|---|---|
| Authentication | Implemented |
| Dashboard | Implemented |
| Tasks | Implemented |
| Subject Management | Implemented |
| Attendance Management | Implemented |
| Assignments | Implemented |
| Weekly Timetable | Implemented |
| Focus Mode | Present in interface |
| Notes | Planned |
| Exams | Planned |

## Future Scope

- Notes management
- Examination planner
- Academic analytics
- Study recommendations
- AI-powered student assistant
- Optional college platform integrations

## Project Vision

EduLife aims to become a unified digital workspace that helps students organize academics, manage deadlines, monitor attendance, improve productivity, and build consistent study habits.

**EduLife — Manage Your Student Life Smarter.**