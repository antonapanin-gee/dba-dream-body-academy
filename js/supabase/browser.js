// Browser entry point: loads supabase-js from a CDN (the site has no bundler)
// and exposes the DBA service modules. Usage in a page:
//   <script src="supabase-config.js"></script>   <!-- public URL + publishable key -->
//   <script type="module">
//     import { dba } from './js/supabase/browser.js';
//     const session = await dba.auth.getSession();
//   </script>
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createDbaClient } from './client.js';
import * as auth from './auth.js';
import * as accounts from './accounts.js';
import * as chat from './voice-chat.js';
import * as nutrition from './nutrition.js';
import * as workouts from './workouts.js';
import * as intake from './intake.js';
import * as traineeProgress from './trainee-progress.js';
import * as myTrainer from './my-trainer.js';
import * as traineeAssign from './trainee-assign.js';
import * as sessionEditor from './session-editor.js';
import * as notifications from './notifications.js';
import * as profile from './profile.js';
import * as sessionRun from './session-run.js';
import * as workoutShare from './workout-share.js';
import * as avatar from './avatar.js';
import * as progressPhotos from './progress-photos.js';
import * as trainerVerification from './trainer-verification.js';
import * as packages from './packages.js';
import * as reminders from './reminders.js';
import * as progressReport from './progress-report.js';
import * as club from './club.js';
import * as traineeActivity from './trainee-activity.js';
import * as reviewQueue from './review-queue.js';
import * as reportLinks from './report-links.js';
import * as checkins from './checkins.js';
import * as trainerWeek from './trainer-week.js';
import * as packageTemplates from './package-templates.js';
import * as packageAssign from './package-assign.js';
import * as voiceUtils from './voice-utils.js';
import { VoiceRecorder } from './voice-recorder.js';

const supabase = createDbaClient({ createClient });

// Pure helpers that do NOT take the client as first argument.
const PURE = new Set(['macrosForPortion', 'caloriesFromMacros', 'validateSet', 'validateOwnExercise', 'exerciseSearchFilter', 'withMuscleFilter', 'intakePromptDismissed', 'normalizeProgress', 'templatePayloadFromDraftExercises', 'cleanTrainerDetails', 'normalizeSessionDetail', 'canEditSession', 'sessionToDraft', 'sessionPayloadFromDraft',
  'cleanName', 'nameProblem', 'normalizeEmail', 'emailProblem', 'profileErrorMessage', 'emailState',
  'restPreset', 'formatRest', 'restTimerState', 'parseSetFact', 'factForTick', 'exerciseProgress', 'sessionProgress', 'canRunSession',
  'exerciseNeighbours', 'questionnaireProblem', 'parseRpe', 'rpeText', 'lastSetFor', 'setTrend', 'workoutNotificationText', 'repeatDraft', 'shareCardText', 'shareState',
  'avatarFileProblem', 'cropSquare', 'dragView', 'initials', 'avatarTone', 'safeAvatarUrl', 'avatarHtml', 'avatarPathFromUrl', 'avatarErrorMessage',
  'angleLabel', 'localDay', 'photoDateText', 'photoFileProblem', 'photoMetaProblem', 'fitWithin', 'groupByDate', 'sortPhotos', 'weightOn', 'measuresOn',
  'captionFor', 'reminderState', 'tileSummary', 'defaultCompare', 'photoChatText', 'photoErrorMessage', 'photoNotificationText',
  'trainerVerifiedFromProfile', 'pendingTrainerNoticeHtml', 'verificationPageHtml', 'checkEmailHtml', 'adminTabsHtml', 'clubVerificationPageHtml',
  'reportPeriod', 'reportDefaultSections', 'reportSectionList', 'reportPeriodProblem', 'reportErrorMessage', 'reportDate', 'reportDeltaText', 'reportFileName', 'reportFormHtml', 'reportSheetHtml', 'reportExportsHtml', 'reportShortDate', 'reportNumber', 'reportWorkoutsWord',
  'packageState', 'sessionWord', 'packageBadgeHtml', 'packageFormProblem', 'packageErrorMessage', 'packageBlockHtml',
  'clubDay', 'clubErrorMessage', 'reminderDefaultsText', 'clubPackagesHtml', 'clubRemindersHtml', 'clubDefaultsNoteHtml', 'clubPeriod', 'clubDashboardHtml', 'auditActionLabel', 'clubAuditHtml', 'clientConsentHtml', 'myClubsHtml', 'linkClubHtml', 'clientClubHtml', 'clubDirectoryHtml', 'clubCabinetHtml',
  'activityState', 'sortByActivity', 'activityLineHtml', 'inactiveSummaryHtml',
  'linkSections', 'sectionsFromList', 'reportLinkUrl', 'tokenFromHash', 'linkState', 'linkExpiryText', 'viewsText', 'reportLinkErrorMessage', 'reportLinkFormHtml', 'reportLinksHtml',
  'dayIso', 'newQuestion', 'normalizeQuestions', 'questionsProblem', 'frequencyText', 'answersFromForm', 'answerText', 'checkinErrorMessage', 'shortDay', 'answerLinesHtml', 'checkinBuilderHtml', 'trainerCheckinsHtml', 'clientCheckinCardHtml', 'checkinFormHtml', 'missedText', 'missesTagHtml', 'checkinStripHtml', 'checkinReminderText', 'checkinSummaryLines',
  'normalizeReviewItem', 'waitingText', 'reviewSummaryLines', 'reviewItemHtml', 'reviewQueueHtml', 'sessionReviewHtml',
  'sessionTimeValue', 'sessionTimeIso', 'reminderSettingsHtml', 'sessionTimeHtml', 'reminderNotificationText', 'reminderErrorMessage',
  'isoDay', 'isoWeek', 'weekMonday', 'weekFromParam', 'weekDays', 'shiftWeek', 'dayText', 'weekTitle', 'calendarStatus', 'weekSummary', 'timeText', 'calendarHref', 'trainerWeekHtml', 'rescheduleHtml', 'calendarErrorMessage',
  'workoutFromTemplate', 'packageFromRow', 'templateErrorMessage', 'packageFieldsFromForm', 'packageTermsText', 'importPlan', 'importResultText',
  'addDays', 'proposeSchedule', 'endsOnFor', 'scheduleProblem', 'schedulePayload', 'assignErrorMessage', 'packagePlaqueHtml', 'templatePickerHtml',
  'assignFormHtml', 'nextAssignDraft', 'assignDraftFromTemplate', 'assignedText', 'packageAssignedNotificationText',
  'unassignConfirmText', 'unassignedText', 'clientPickerHtml', 'templateClientsHtml']);

/** @param {Record<string, any>} mod */
const bind = (mod) => Object.fromEntries(
  Object.entries(mod).map(([k, v]) => [k, typeof v === 'function' && !PURE.has(k) ? (...a) => v(supabase, ...a) : v]),
);

export const dba = {
  supabase,
  auth: bind(auth),
  accounts: bind(accounts),
  chat: { ...bind(chat), VoiceRecorder, ...voiceUtils },
  nutrition: bind(nutrition),
  workouts: bind(workouts),
  intake: bind(intake),
  traineeProgress: bind(traineeProgress),
  myTrainer: bind(myTrainer),
  traineeAssign: bind(traineeAssign),
  sessionEditor: bind(sessionEditor),
  notifications: bind(notifications),
  profile: bind(profile),
  sessionRun: bind(sessionRun),
  workoutShare: bind(workoutShare),
  avatar: bind(avatar),
  progressPhotos: bind(progressPhotos),
  trainerVerification: bind(trainerVerification),
  packages: bind(packages),
  reminders: bind(reminders),
  progressReport: bind(progressReport),
  club: bind(club),
  traineeActivity: bind(traineeActivity),
  reviewQueue: bind(reviewQueue),
  reportLinks: bind(reportLinks),
  checkins: bind(checkins),
  trainerWeek: bind(trainerWeek),
  packageTemplates: bind(packageTemplates),
  packageAssign: bind(packageAssign),
};
