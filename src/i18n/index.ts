import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

const resources = {
  en: {
    translation: {
      brand: 'StudyPilot',
      nav: {
        dashboard: 'Dashboard',
        assistant: 'AI Assistant',
        calendar: 'Calendar',
        tasks: 'Tasks',
        lectures: 'Lectures & Notes',
        practice: 'Practice',
        settings: 'Settings',
      },
      common: {
        save: 'Save',
        cancel: 'Cancel',
        confirm: 'Confirm',
        edit: 'Edit',
        delete: 'Delete',
        add: 'Add',
        loading: 'Loading...',
        signOut: 'Sign out',
        todayIST: 'Today (IST)',
      },
      dashboard: {
        title: 'Study Overview',
        todaysPlan: "Today's Plan",
        deadlines: 'Upcoming Deadlines',
        courseProgress: 'Course Progress',
        pendingCard: 'Pending Tasks',
        streak: 'Daily Streak',
        days: 'days',
        emptyPlan: 'No study sessions scheduled for today yet.',
        askAiToPlan: 'Ask AI to plan my day',
        loadSample: 'Load sample study plan',
      },
      auth: {
        welcomeBack: 'Sign in to StudyPilot',
        createAccount: 'Create your student account',
        chooseLanguageTitle: 'How should StudyPilot talk to you?',
        chooseLanguageSubtitle: 'Pick your preferred language style. You can change this anytime in Settings.',
      },
    },
  },
  hinglish: {
    translation: {
      brand: 'StudyPilot',
      nav: {
        dashboard: 'Dashboard',
        assistant: 'AI Assistant',
        calendar: 'Calendar',
        tasks: 'Tasks',
        lectures: 'Lectures & Notes',
        practice: 'Practice',
        settings: 'Settings',
      },
      common: {
        save: 'Save karein',
        cancel: 'Cancel',
        confirm: 'Confirm karein',
        edit: 'Edit',
        delete: 'Delete',
        add: 'Add karein',
        loading: 'Load ho raha hai...',
        signOut: 'Sign out',
        todayIST: 'Aaj (IST)',
      },
      dashboard: {
        title: 'Aaj ki Padhai',
        todaysPlan: 'Aaj ka Plan',
        deadlines: 'Aane wali Deadlines',
        courseProgress: 'Course Progress',
        pendingCard: 'Pending Tasks',
        streak: 'Daily Streak',
        days: 'din',
        emptyPlan: 'Aaj ke liye abhi koi study session schedule nahi hai.',
        askAiToPlan: 'AI se aaj ka plan banwayein',
        loadSample: 'Sample study plan load karein',
      },
      auth: {
        welcomeBack: 'StudyPilot mein Sign in karein',
        createAccount: 'Apna student account banayein',
        chooseLanguageTitle: 'StudyPilot aapse kis language mein baat kare?',
        chooseLanguageSubtitle: 'Apna pasandida style chunein. Baad mein Settings se badal sakte hain.',
      },
    },
  },
};

void i18n.use(initReactI18next).init({
  resources,
  lng: 'en',
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;
