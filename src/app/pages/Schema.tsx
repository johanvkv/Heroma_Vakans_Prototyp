/**
 * SCHEMA — Schedule view. Mode B.
 * Substitute panel slides in from bottom on "Hitta vikarie" / "Boka extrapass".
 * Columns align with the main schedule via shared scroll sync.
 */
import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { PageLayout } from '../components/ui-kit';
import { BreadcrumbItem } from '../components/Breadcrumbs';
import TagBox    from 'devextreme-react/tag-box';
import SelectBox from 'devextreme-react/select-box';
import TextBox   from 'devextreme-react/text-box';
import TextArea  from 'devextreme-react/text-area';
import Popup     from 'devextreme-react/popup';
import CheckBox  from 'devextreme-react/check-box';
import ContextMenu from 'devextreme-react/context-menu';
import { useNavigate } from 'react-router';
import { persons, getActiveEmployment, fullName } from '../../data';
import { PRESCHOOL_SUBSTITUTE_PROFILES, SUBSTITUTE_ROSTER } from '../../data/substituteRoster';
import { CARE_PEOPLE, CARE_REGIONS, CARE_SERVICE_LABELS, CARE_UNIT_BY_ID, CARE_UNITS, canSeeCareUnit, type CareService, type CareRegion, type CareUnit } from '../../data/careOrganisation';
import { CaseActivityModal } from '../components/CaseActivityModal';
import { VikariehanteringViewSwitcher, type VikariehanteringView } from '../components/VikariehanteringViewSwitcher';
import { useOptionalAutomation } from '../components/AutomationContext';
import { useRole } from '../components/RoleContext';
import type { CaseActivity, CaseActivityResponse } from '../components/CaseActivityModal';

// ─── Types ───────────────────────────────────────────────────────────────────

type ShiftType    = 'morning' | 'day' | 'evening' | 'night';
type PeriodType   = 'dag' | 'arbetsvecka' | 'vecka' | 'sjuDagar' | 'femDagar' | 'manad' | 'period' | 'ar';
type ViewType     = 'day-columns' | 'month-columns' | 'year-columns';
type ColorScheme  = 'normal' | 'past' | 'absence' | 'vacant' | 'filled' | 'ordered';
type OrganisationScenario = 'clinic' | 'school' | 'schoolTimeline';
type ActivityKind = 'pedagogical' | 'outdoors' | 'meals' | 'rest';
type ActivityFilterKind = ActivityKind;

interface ScheduleActivity {
  id: string;
  employeeId: string;
  dateStr: string;
  kind: ActivityKind;
  label: string;
  start: string;
  end: string;
}

type ScheduleSelectionAnchor =
  | { kind: 'cell'; personId: string; dateStr: string }
  | { kind: 'person'; personId: string };

interface ScheduleSelectionTargets {
  cellKeys: string[];
  personIds: string[];
}

interface ScheduleSelectionMenu extends ScheduleSelectionTargets {
  x: number;
  y: number;
  fromPersonDetail?: boolean;
}

interface PreschoolDayPattern {
  shift: Shift;
  activities: Array<{ kind: ActivityKind; start: string; end: string }>;
}
interface EmployeeDaySchedule {
  dateStr: string;
  shift: Shift;
  activities: ScheduleActivity[];
  absenceLabel?: string;
}

interface ActivityFill {
  activityId: string;
  dateStr: string;
  shift: Shift;
  substituteId: string;
  substituteName: string;
  substituteRole: string;
}

interface RemainingPass {
  id: string;
  dateStr: string;
  unitId: string;
  unit: string;
  shift: Shift;
  activities: ScheduleActivity[];
  assignedSubstituteId?: string;
  assignedSubstituteName?: string;
}

const EMPLOYEE_COLUMN_WIDTH = 280;
const VIEW_COLUMN_WIDTH: Record<ViewType, number> = {
  'day-columns': 130,
  'month-columns': 48,
  'year-columns': 100,
};

function getScheduleTableMinWidth(viewType: ViewType, columnCount: number): number {
  return EMPLOYEE_COLUMN_WIDTH + VIEW_COLUMN_WIDTH[viewType] * columnCount;
}

interface Shift            { type: ShiftType; start: string; end: string; }
interface EmployeeGroup    { id: string; label: string; category: 'team'|'role'|'department'|'functional'; }
interface OrganisationGroup { id: string; label: string; kind: 'clinic'|'department'|'team'|'activity'; personIds: string[]; parentId?: string; depth?: number; }
type ResourceBoardOrgLevel = 'education' | 'rectorate' | 'preschool' | 'team' | 'department' | 'organisation';
interface ResourceBoardOrgOption { id: string; label: string; level: ResourceBoardOrgLevel; personIds: string[]; unitIds?: string[]; }
type ResourceNeedTimeWindow = 'all' | 'today' | 'this-week' | 'after-this-week';
type CareEmployeeSortMode = 'unit-role' | 'day-pass' | 'name' | 'absence';
interface ViewColumn       { date: Date; header: string; subHeader?: string; isWeekend?: boolean; }
interface ShiftFill        { personId: string; dateStr: string; fillType: 'substitute'|'extra'; person: { name: string; role: string }; substituteId?: string; shift?: Shift; }
interface ScheduleEmployee { id: string; name: string; role: string; organisation: string; department: string; team?: string; teamId?: string; fmgGroup: string; unitId?: string; service?: CareService; region?: CareRegion; }
interface ResourceOrder {
  id: string;
  personId: string;
  unitId?: string;
  personName: string;
  role: string;
  dateStr: string;
  shift: Shift;
  activities?: ScheduleActivity[];
  assignmentNeedsReview?: boolean;
  assignmentOriginalDateStr?: string;
  resourceType: 'vikarie' | 'extrapass';
  status: ResourceOrderStatus;
  orderedBy: string;
  handledBy: string;
  invitedSubstitutes: ResourceOrderInvite[];
  acceptedSubstituteId?: string;
}
type ResourceNeedStatus = 'Öppet' | 'Tillsatt' | 'Borttaget';
interface ResourceNeed {
  id: string;
  seriesId?: string;
  personId: string;
  unitId?: string;
  personName: string;
  role: string;
  dateStr: string;
  sourceDateStr?: string;
  shift: Shift;
  activities?: ScheduleActivity[];
  assignmentNeedsReview?: boolean;
  assignmentOriginalDateStr?: string;
  reason?: AbsenceReason;
  source: 'frånvaro' | 'pass' | 'vakans';
  status: ResourceNeedStatus;
  workflowStatus?: ResourceOrderStatus;
  createdBy: string;
  handledBy: string;
  assignedSubstituteId?: string;
  assignedSubstituteName?: string;
}
interface PassSeriesTarget {
  personId: string;
  seriesId?: string;
  personName: string;
  role: string;
  unitId: string;
  dateStr: string;
  shift: Shift;
  needId?: string;
  source: ResourceNeed['source'];
  reason?: AbsenceReason;
}
type ResourceOrderStatus = 'Beställd' | 'Under behandling' | 'Förfrågan skickad' | 'Besvarad' | 'Tillsatt' | 'Avbruten';
function resourceNeedLabel(source: ResourceNeed['source'] | undefined): string {
  return source === 'frånvaro' ? 'Frånvaro' : source === 'vakans' ? 'Resursbehov' : 'Extrapass';
}
function hasAssignedActivityForPass(activityFills: Record<string, ActivityFill>, passKey: string): boolean {
  return Object.keys(activityFills).some(activityId => activityId.startsWith(`${passKey}|`));
}
type ResourceResponseStatus = 'Avvaktar' | 'Tillgänglig' | 'Kan inte';
interface ResourceOrderInvite {
  substituteId: string;
  name: string;
  role: string;
  response: ResourceResponseStatus;
  responseText?: string;
}
type SubstituteCostLevel = 'Gratis' | 'Kostnadsnivå 1' | 'Kostnadsnivå 2' | 'Kostnadsnivå 3';
interface SubstituteCandidate { id: string; name: string; role: string; category: string; costLevel: SubstituteCostLevel; employmentType?: 'fastanställd' | 'timanställd'; ownUnitIds?: string[]; competencies?: string[]; }
interface CandidateMatchCriterion { label: string; achieved: number; possible: number; detail: string; }
interface CandidateMatch { percent: number; tone: 'green' | 'yellow' | 'red'; criteria: CandidateMatchCriterion[]; blocker?: string; }
const OWN_UNIT_CATEGORY_FILTER_ID = '__egna-vikarier__';
function getCandidateScreeningFlags(candidateId: string) {
  const digits = candidateId.match(/\d+/)?.[0];
  const score = digits ? Number(digits) : candidateId.split('').reduce((total, character) => total + character.charCodeAt(0), 0);
  return { continuity: score % 4 !== 0, clearance: score % 7 !== 0, onboarded: score % 5 !== 0 };
}
function initialsFromName(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? '').join('').toLocaleUpperCase('sv');
}
interface SubAvailability  { startH: number; startM: number; endH: number; endM: number; }
type SubstituteAvailabilityOverrides = Record<string, SubAvailability | null>;
type SubstituteAbsences = Record<string, AbsenceReason>;
interface SubstituteDetails {
  phone: string;
  email: string;
  competencies: string[];
  atlHours: number;
  maxAtlHours: number;
}
type CompensationPreference = 'tid' | 'pengar';
const CANDIDATE_COMPENSATION_STORAGE_KEY = 'heroma-omsorg.candidate-compensation';
const NO_REPLACEMENT_STORAGE_KEY = 'heroma-omsorg.no-replacement-passes';
function defaultCompensationPreference(candidate: SubstituteCandidate): CompensationPreference {
  return isPermanentCandidate(candidate) ? 'tid' : 'pengar';
}

const LAS_MAX_HOURS = 360;
const ATL_MAX_HOURS = 200;
function isHourlyCandidate(candidate: SubstituteCandidate): boolean {
  return candidate.category === 'Timanställd' || candidate.category === 'Timvikarie';
}
function isPermanentCandidate(candidate: SubstituteCandidate): boolean {
  return candidate.employmentType === 'fastanställd' || candidate.category === 'Fastanställd' || candidate.category === 'Tillgänglig medarbetare';
}
function candidateLasHours(candidateId: string): number {
  const numericId = Number(candidateId.match(/\d+/)?.[0] ?? 1);
  // Deterministic sample values for the prototype; the real limit belongs in settings.
  return 20 + ((numericId * 83) % (LAS_MAX_HOURS - 19));
}
function candidateAtlHours(candidateId: string, details?: SubstituteDetails): number {
  if (details) return details.atlHours;
  const numericId = Number(candidateId.match(/\d+/)?.[0] ?? 1);
  return 18 + ((numericId * 41) % (ATL_MAX_HOURS - 17));
}
function hourUsageTone(hours: number, maximum: number): 'green' | 'yellow' | 'red' {
  const ratio = maximum > 0 ? hours / maximum : 0;
  return ratio >= 0.9 ? 'red' : ratio >= 0.7 ? 'yellow' : 'green';
}
function candidateHoursSummary(candidate: SubstituteCandidate, details?: SubstituteDetails): string | null {
  if (isHourlyCandidate(candidate)) return `LAS ${candidateLasHours(candidate.id)}/${LAS_MAX_HOURS} h`;
  if (isPermanentCandidate(candidate)) return `ATL ${candidateAtlHours(candidate.id, details)}/${ATL_MAX_HOURS} h`;
  return null;
}
interface SubBookedShift { dateStr: string; start: string; end: string; personId?: string; activities?: ScheduleActivity[]; }
interface CandidateBlockedInterval { startMinute: number; endMinute: number; reason: string; }
interface DeclaredUnavailableTime { weekday: number; start: string; end: string; }
interface DetailState {
  empId: string; empName: string; empRole: string;
  dateStr: string; shift: Shift; color: ColorScheme;
}

interface SubPanelState {
  personId: string;
  dateStr: string;
  shift: Shift;
  fillType: 'substitute' | 'extra';
  targetPersonName: string;
  targetUnit?: string;
  targetType?: 'pass' | 'activity';
  targetActivityId?: string;
  targetActivityLabel?: string;
  targetRemainingPassId?: string;
  unitLocked?: boolean;
  matchCandidates?: boolean;
  targetRole?: string;
}
interface ConfirmState {
  substitutes: SubstituteCandidate[];
  targetPersonId: string;
  targetDateStr: string;
  targetShift: Shift;
  fillType: 'substitute' | 'extra';
  unit: string;
  targetType?: 'pass' | 'activity';
  targetActivityId?: string;
  targetActivityLabel?: string;
  targetRemainingPassId?: string;
  unitLocked?: boolean;
  costApproval?: boolean;
  directAssignment?: boolean;
}
interface OpenRequestState {
  substitutes: SubstituteCandidate[];
  dateStr: string;
  shift: Shift;
  role: string;
  unit: string;
}
interface ResourceOrderDialogState {
  personId: string;
  personName: string;
  role: string;
  dateStr: string;
  shift: Shift;
  resourceType: 'vikarie' | 'extrapass';
  unitId?: string;
  activities?: ScheduleActivity[];
  message?: string;
}
interface SubstituteDetailState { substituteId: string; dateStr: string; directAssignmentAllowed?: boolean; }
type AbsenceReason = 'Sjuk' | 'VAB' | 'Tjänstledig' | 'Semester';
interface AbsenceDialogState {
  personId: string;
  personName: string;
  dateStr: string;
  shift: Shift;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  reason: AbsenceReason;
}
interface AbsenceInterval { start: string; end: string; }
type OrderContextActionId = 'start-processing' | 'send-order' | 'cancel-order' | 'approve-response';
interface OrderContextAction {
  id: OrderContextActionId;
  text: string;
  icon: string;
  substituteId?: string;
  beginGroup?: boolean;
}
type KanbanOrderContextAction =
  | OrderContextAction
  | (Omit<OrderContextAction, 'id'> & { id: 'register-responses' })
  | (Omit<OrderContextAction, 'id'> & { id: 'choose-substitute' })
  | (Omit<OrderContextAction, 'id'> & { id: 'take-back' });
type ResourceNeedActionId = 'open' | 'comment' | 'remove' | 'assign' | 'assign-direct' | 'order' | 'find-substitute' | 'split-series';
interface ResourceNeedAction { id: ResourceNeedActionId; text: string; icon: string; }

// ─── Constants ───────────────────────────────────────────────────────────────

const TODAY_STR = toDateStr(new Date());

type ContextTargetType = 'absence' | 'vacant' | 'normal';
type ContextActionId = 'find-substitute' | 'find-activity-substitute' | 'make-vacancy' | 'primary' | 'order-resource' | 'show-details' | 'create-absence' | 'assign-direct' | 'mark-no-replacement' | 'clear-no-replacement' | 'select-absence-series' | 'comment-selection';
type OrganisationActionId = 'open' | 'close' | 'settings';
type SubstituteContextActionId = 'show-details' | 'edit-availability' | 'mark-unavailable' | 'restore-availability' | 'report-sick' | 'clear-sickness' | 'send-request' | 'assign-direct';
interface SubstituteContextAction { id: SubstituteContextActionId; text: string; icon: string; beginGroup?: boolean; }
interface SubstituteContextTarget { substituteId: string; dateStr: string; }

interface ContextAction {
  id: ContextActionId;
  text: string;
  icon: string;
  beginGroup?: boolean;
  disabled?: boolean;
  title?: string;
  activity?: ScheduleActivity;
}

function renderSchemaContextMenuItem(item: { id?: string; text?: string; icon?: string; disabled?: boolean; title?: string }) {
  const icon = item.id === 'assign-direct' ? 'robot' : item.icon ?? 'circle';
  return (
    <span className={`schema-context-menu-item${item.disabled ? ' schema-context-menu-item-disabled' : ''}`} aria-disabled={item.disabled || undefined} title={item.title}>
      <i className={`fa-solid fa-${icon}`} aria-hidden="true" />
      <span>{item.text}</span>
    </span>
  );
}

function getActivityReplacementAction(activity: ScheduleActivity, mode: 'care' | 'hospital' | 'preschool'): ContextAction {
  const shortLabel = (mode === 'care' ? CARE_ACTIVITY_ABBREVIATIONS
    : mode === 'hospital' ? HOSPITAL_ACTIVITY_ABBREVIATIONS : PRESCHOOL_ACTIVITY_ABBREVIATIONS)[activity.kind];
  return {
    id: 'find-activity-substitute',
    text: `Hitta ersättare – ${shortLabel}`,
    icon: 'user-magnifying-glass',
    title: `Hitta ersättare för ${activity.label} · ${activity.start}–${activity.end}`,
    activity,
  };
}

function ContextKebabButton({ targetSelector, onActivate, className = '', label = 'Fler åtgärder' }: {
  targetSelector?: string;
  onActivate?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
  label?: string;
}) {
  const activate = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (onActivate) {
      onActivate(event);
      return;
    }
    const target = targetSelector ? event.currentTarget.closest(targetSelector) : null;
    if (!target) return;
    const rect = event.currentTarget.getBoundingClientRect();
    window.setTimeout(() => target.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.bottom,
      button: 2,
      buttons: 2,
    })), 0);
  };

  return <button
    type="button"
    className={`schema-context-kebab ${className}`.trim()}
    aria-label={label}
    aria-haspopup="menu"
    title={label}
    onClick={activate}
    onDoubleClick={event => event.stopPropagation()}
    onDragStart={event => { event.preventDefault(); event.stopPropagation(); }}
  ><i className="fa-solid fa-ellipsis-vertical" aria-hidden="true" /></button>;
}

function NewMessageIndicator({ className = '' }: { className?: string }) {
  return <span className={`schema-new-message-indicator ${className}`.trim()} role="img" aria-label="Nytt meddelande" title="Nytt meddelande">
    <i className="fa-solid fa-comment" aria-hidden="true" />
  </span>;
}

function isConversationMessage(activity: Pick<CaseActivity, 'type' | 'author'>): boolean {
  return activity.type === 'message' && activity.author !== 'Systemet';
}

function MessageIndicator({ hasMessages, unread, className = '' }: { hasMessages: boolean; unread: boolean; className?: string }) {
  if (!hasMessages) return null;
  const label = unread ? 'Nytt meddelande' : 'Meddelanden i händelseloggen';
  return <span className={`schema-new-message-indicator schema-message-indicator ${unread ? 'is-unread' : 'is-read'} ${className}`.trim()} role="img" aria-label={label} title={label}>
    <i className="fa-solid fa-comment" aria-hidden="true" />
  </span>;
}

function SubstituteDetailLink({ name, substituteId, dateStr, onOpen }: {
  name: string;
  substituteId?: string;
  dateStr: string;
  onOpen?: (substituteId: string, dateStr: string) => void;
}) {
  if (!substituteId || !onOpen) return <>{name}</>;
  return <button
    type="button"
    className="schema-assigned-substitute-link"
    aria-haspopup="dialog"
    title={`Visa kandidatdetaljer för ${name}`}
    onClick={event => { event.stopPropagation(); onOpen(substituteId, dateStr); }}
    onDoubleClick={event => event.stopPropagation()}
  >{name}</button>;
}

function getContextActions(type: ContextTargetType, resourceNeedMode = false, isAssigned = false, isRemainingPass = false, careMode = false): ContextAction[] {
  const directAssignment = resourceNeedMode && !isAssigned
    ? [{ id: 'assign-direct' as const, text: 'Tillsätt direkt', icon: 'robot', beginGroup: true }]
    : [];
  if (isRemainingPass && !isAssigned) {
    return [
      { id: 'primary', text: 'Hitta vikarie', icon: 'user' },
      { id: 'find-substitute', text: 'Hitta ersättare', icon: 'user-magnifying-glass' },
      { id: 'order-resource', text: careMode ? 'Beställ' : 'Bemanna', icon: 'cart-shopping' },
      ...directAssignment,
      { id: 'show-details', text: 'Visa passdetaljer', icon: 'circle-info', beginGroup: true },
    ];
  }
  if (type === 'absence') {
    return [
      { id: 'find-substitute', text: 'Hitta ersättare', icon: 'user' },
      { id: 'order-resource', text: careMode ? 'Beställ' : 'Bemanna', icon: 'cart-shopping' },
      ...directAssignment,
      { id: 'make-vacancy', text: careMode || resourceNeedMode ? 'Skapa resursbehov' : 'Gör till resursbehov', icon: 'user-clock' },
      { id: 'show-details', text: 'Visa frånvarodetaljer', icon: 'circle-info', beginGroup: true },
    ];
  }
  return [
    { id: 'find-substitute', text: 'Hitta ersättare', icon: 'user' },
    {
      id: 'primary',
      text: careMode || resourceNeedMode ? 'Skapa resursbehov' : type === 'vacant' ? 'Hitta vikarie' : 'Boka extrapass',
      icon: type === 'vacant' ? 'user' : 'plus',
    },
    { id: 'order-resource', text: careMode ? 'Beställ' : 'Bemanna', icon: 'cart-shopping' },
    ...directAssignment,
    { id: 'create-absence', text: 'Skapa frånvaro', icon: 'calendar-xmark' },
    { id: 'show-details', text: 'Visa passdetaljer', icon: 'circle-info', beginGroup: true },
  ];
}

const SUBSTITUTE_CANDIDATES: SubstituteCandidate[] = SUBSTITUTE_ROSTER;

const SUB_DETAILS: Record<string, SubstituteDetails> = {
  sub1: { phone: '070-123 45 67', email: 'anna.viksson@vardpool.se',    competencies: ['Demens', 'Palliation', 'Sondmatning'],             atlHours: 145, maxAtlHours: ATL_MAX_HOURS },
  sub2: { phone: '072-234 56 78', email: 'erik.lindqvist@vardpool.se',  competencies: ['Akutvård', 'IV-behandling', 'Insulingivning'],       atlHours: 88,  maxAtlHours: ATL_MAX_HOURS },
  sub3: { phone: '073-345 67 89', email: 'maria.svensson@vardpool.se',  competencies: ['Demens', 'Rehabilitering'],                         atlHours: 160, maxAtlHours: ATL_MAX_HOURS },
  sub4: { phone: '076-456 78 90', email: 'jonas.berg@vardpool.se',      competencies: ['Medicinsk vård', 'Sårbehandling', 'Läkemedel'],      atlHours: 112, maxAtlHours: ATL_MAX_HOURS },
  sub5: { phone: '070-567 89 01', email: 'karin.nilsson@vardpool.se',   competencies: ['Barnomsorg', 'Demens'],                             atlHours: 72,  maxAtlHours: ATL_MAX_HOURS },
  sub6: { phone: '073-678 90 12', email: 'peter.holm@vardpool.se',      competencies: ['Kirurgi', 'Akutvård', 'Smärtlindring'],             atlHours: 130, maxAtlHours: ATL_MAX_HOURS },
  sub7: { phone: '070-789 01 23', email: 'sara.lundberg@vardpool.se',   competencies: ['Rehabilitering', 'Hemtjänst'],                      atlHours: 55,  maxAtlHours: ATL_MAX_HOURS },
  sub8: { phone: '072-890 12 34', email: 'anders.persson@vardpool.se',  competencies: ['Intensivvård', 'Neurologi', 'HLR-instruktör'],       atlHours: 168, maxAtlHours: ATL_MAX_HOURS },
};

// Pre-existing booked shifts for substitutes (date → time range)
const SUB_BOOKED_SHIFTS: Record<string, SubBookedShift[]> = {
  sub1: [{ dateStr: '2026-09-05', start: '08:00', end: '17:00' }],
  sub2: [{ dateStr: '2026-09-04', start: '14:30', end: '22:30' }, { dateStr: '2026-09-07', start: '06:45', end: '15:00' }],
  sub3: [{ dateStr: '2026-09-06', start: '06:45', end: '15:00' }],
  sub5: [{ dateStr: '2026-09-03', start: '22:00', end: '06:00' }],
  sub8: [{ dateStr: '2026-09-05', start: '06:45', end: '15:00' }, { dateStr: '2026-09-06', start: '06:45', end: '15:00' }],
};

// Example candidate-entered blocked time windows for the hospital prototype (weekday uses JS Sunday=0).
const SUB_DECLARED_UNAVAILABLE_TIMES: Record<string, DeclaredUnavailableTime[]> = {
  sub1: [{ weekday: 2, start: '12:00', end: '14:30' }],
  sub6: [{ weekday: 5, start: '16:00', end: '18:00' }],
};

const SUBSTITUTE_ROLES = [...new Set(SUBSTITUTE_CANDIDATES.map(s => s.role))].map(r => ({ id: r, label: r }));
const SUBSTITUTE_CATEGORIES = [...new Set(SUBSTITUTE_CANDIDATES.map(s => s.category))].map(category => ({ id: category, label: category }));
const SUBSTITUTE_UNITS = [
  { id: 'medicinmottagningen', label: 'Medicinmottagningen' },
  { id: 'akutmottagningen', label: 'Akutmottagningen' },
  { id: 'hemtjansten', label: 'Hemtjänsten' },
  { id: 'vardavdelning-1', label: 'Vårdavdelning 1' },
];
const ALL_GROUPS: EmployeeGroup[] = [
  { id: 'alla',           label: 'Alla medarbetare',   category: 'team'       },
  { id: 'team1',          label: 'Team 1',             category: 'team'       },
  { id: 'team2',          label: 'Team 2',             category: 'team'       },
  { id: 'sjukskoterskor', label: 'Sjuksköterskor',     category: 'role'       },
  { id: 'underskotare',   label: 'Undersköterskor',    category: 'role'       },
  { id: 'lakare',         label: 'Läkare',             category: 'role'       },
  { id: 'medicin',        label: 'Medicinmottagningen', category: 'department' },
  { id: 'samverkanspass', label: 'Samverkanspass',     category: 'functional' },
];

const PASS_TYPES     = [{ id:'alla',label:'Alla pass'},{id:'morgan',label:'Morgonpass'},{id:'dag',label:'Dagpass'},{id:'kvall',label:'Kvällspass'},{id:'natt',label:'Nattpass'}];
const TIME_FLEXIBILITY = [
  { id: 0, label: 'Ingen avvikelse' },
  { id: 1, label: 'Upp till 1 timme kortare' },
  { id: 2, label: 'Upp till 2 timmar kortare' },
  { id: 3, label: 'Upp till 3 timmar kortare' },
];
const DEFAULT_ORDER_INVITES: ResourceOrderInvite[] = [
  { substituteId: 'sub3', name: 'Maria Svensson', role: 'Undersköterska', response: 'Tillgänglig', responseText: 'Jag kan ta passet.' },
  { substituteId: 'sub2', name: 'Erik Lindqvist', role: 'Sjuksköterska', response: 'Kan inte', responseText: 'Jag är redan bokad.' },
  { substituteId: 'sub7', name: 'Sara Lundberg', role: 'Undersköterska', response: 'Avvaktar' },
];
const TIME_PERIODS   = [{ id:'dag',label:'Dag'},{id:'arbetsvecka',label:'Arbetsvecka'},{id:'vecka',label:'Vecka'},{id:'sjuDagar',label:'Sju dagar'},{id:'femDagar',label:'Fem dagar'},{id:'manad',label:'Månad'},{id:'period',label:'Period'},{id:'ar',label:'År'}];
const SHIFT_DEFS: Record<ShiftType,{start:string;end:string}> = {
  morning:{start:'06:45',end:'15:00'}, day:{start:'08:00',end:'17:00'},
  evening:{start:'14:30',end:'22:30'}, night:{start:'22:00',end:'06:00'},
};
const PASS_TO_SHIFT: Record<string,ShiftType> = { morgan:'morning', dag:'day', kvall:'evening', natt:'night' };
const DAY_NAMES = ['Måndag','Tisdag','Onsdag','Torsdag','Fredag','Lördag','Söndag'];
const DAY_CHARS = ['M','T','O','T','F','L','S'];
const MTH_SHORT = ['Jan','Feb','Mar','Apr','Maj','Jun','Jul','Aug','Sep','Okt','Nov','Dec'];

const _pid0 = persons[0]?.id ?? '';
const _pid1 = persons[1]?.id ?? '';
const _pid2 = persons[2]?.id ?? '';
const _pid3 = persons[3]?.id ?? '';
const _pid4 = persons[4]?.id ?? '';
const _pid5 = persons[5]?.id ?? '';
const _pid6 = persons[6]?.id ?? '';
const _pid10 = persons[10]?.id ?? '';
const _pid12 = persons[12]?.id ?? '';
const _pid14 = persons[14]?.id ?? '';
const _pid16 = persons[16]?.id ?? '';
const _pid18 = persons[18]?.id ?? '';

function dateOffsetFromToday(days: number): string {
  return toDateStr(addDays(parseDate(TODAY_STR), days));
}

const ABSENCE_SHIFTS: Record<string,Shift> = {
  [`${_pid0}|${TODAY_STR}`]: { type:'day',     start:'08:00', end:'17:00' },
  [`${_pid0}|${dateOffsetFromToday(1)}`]: { type:'day', start:'08:00', end:'17:00' },
  [`${_pid0}|${dateOffsetFromToday(2)}`]: { type:'day', start:'08:00', end:'17:00' },
  [`${_pid1}|2026-09-04`]:   { type:'evening', start:'14:30', end:'22:30' },
  [`${_pid3}|${dateOffsetFromToday(1)}`]: { type:'day', start:'08:00', end:'17:00' },
  [`${_pid2}|2026-09-05`]:   { type:'morning', start:'06:45', end:'15:00' },
  [`${_pid2}|2026-09-06`]:   { type:'morning', start:'06:45', end:'15:00' },
  [`${_pid2}|2026-09-07`]:   { type:'day',     start:'08:00', end:'17:00' },
  [`${_pid3}|2026-09-05`]:   { type:'night',   start:'22:00', end:'06:00' },
  [`${_pid3}|2026-09-07`]:   { type:'evening', start:'14:30', end:'22:30' },
  [`${_pid4}|${dateOffsetFromToday(2)}`]: { type:'morning', start:'06:45', end:'15:00' },
  [`${_pid4}|${dateOffsetFromToday(3)}`]: { type:'morning', start:'06:45', end:'15:00' },
  [`${_pid4}|${dateOffsetFromToday(4)}`]: { type:'morning', start:'06:45', end:'15:00' },
  [`${_pid4}|${dateOffsetFromToday(5)}`]: { type:'morning', start:'06:45', end:'15:00' },
  [`${_pid4}|2026-09-06`]:   { type:'day',     start:'08:00', end:'17:00' },
  [`${_pid5}|2026-09-04`]:   { type:'night',   start:'22:00', end:'06:00' },
  [`${_pid5}|2026-09-06`]:   { type:'morning', start:'06:45', end:'15:00' },
  [`${_pid10}|2026-09-10`]:  { type:'day',     start:'08:00', end:'17:00' },
  [`${_pid12}|2026-09-11`]:  { type:'evening', start:'14:30', end:'22:30' },
  [`${_pid14}|2026-09-15`]:  { type:'morning', start:'06:45', end:'15:00' },
  [`${_pid16}|2026-09-17`]:  { type:'day',     start:'08:00', end:'17:00' },
  [`${_pid18}|2026-09-22`]:  { type:'night',   start:'22:00', end:'06:00' },
};

// Runtime-created absences are kept alongside the seeded examples so all existing
// schedule helpers (colour, vacancy handling and details) treat them as real absences.
const RUNTIME_ABSENCE_SHIFTS: Record<string, Shift> = { ...ABSENCE_SHIFTS };
const RUNTIME_ABSENCE_INTERVALS: Record<string, AbsenceInterval> = {};
const RUNTIME_ABSENCE_REASONS: Record<string, AbsenceReason> = {
  [`${_pid0}|${TODAY_STR}`]: 'Sjuk',
  [`${_pid0}|${dateOffsetFromToday(1)}`]: 'Sjuk',
  [`${_pid0}|${dateOffsetFromToday(2)}`]: 'Sjuk',
  [`${_pid1}|2026-09-04`]: 'VAB',
  [`${_pid3}|${dateOffsetFromToday(1)}`]: 'VAB',
  [`${_pid4}|${dateOffsetFromToday(2)}`]: 'Semester',
  [`${_pid4}|${dateOffsetFromToday(3)}`]: 'Semester',
  [`${_pid4}|${dateOffsetFromToday(4)}`]: 'Semester',
  [`${_pid4}|${dateOffsetFromToday(5)}`]: 'Semester',
};
// Calendar-day markers also cover days off inside an absence period. Pass-level
// absences remain separate so days off never create staffing needs.
const RUNTIME_ABSENCE_DAYS: Record<string, AbsenceReason> = { ...RUNTIME_ABSENCE_REASONS };
const INITIAL_RESOURCE_NEED_KEYS = new Set([`${_pid0}|${TODAY_STR}`, `${_pid3}|${dateOffsetFromToday(1)}`, `${_pid4}|${dateOffsetFromToday(2)}`]);
const REPLACED_PAST_PRESCHOOL_ABSENCE_KEYS = [
  `${_pid2}|2026-09-05`, `${_pid10}|2026-09-10`, `${_pid12}|2026-09-11`,
  `${_pid14}|2026-09-15`, `${_pid16}|2026-09-17`, `${_pid18}|2026-09-22`,
];
function getAbsenceCaption(personId: string, dateStr: string): string | undefined {
  const key = `${personId}|${dateStr}`;
  if (!RUNTIME_ABSENCE_SHIFTS[key] && !RUNTIME_ABSENCE_DAYS[key]) return undefined;
  const reason = RUNTIME_ABSENCE_DAYS[key] ?? RUNTIME_ABSENCE_REASONS[key];
  const interval = RUNTIME_ABSENCE_INTERVALS[key];
  return `Frånvaro${interval ? ` ${interval.start}–${interval.end}` : ''}${reason ? ` · ${reason}` : ''}`;
}
function getAbsenceInterval(personId: string, dateStr: string): AbsenceInterval | undefined {
  const key = `${personId}|${dateStr}`;
  return RUNTIME_ABSENCE_INTERVALS[key] ?? RUNTIME_ABSENCE_SHIFTS[key];
}
function getAbsenceStaffingShift(personId: string, dateStr: string, shift: Shift): Shift {
  const interval = RUNTIME_ABSENCE_INTERVALS[`${personId}|${dateStr}`];
  return interval ? { ...shift, ...interval } : shift;
}
function isPartialAbsence(personId: string, dateStr: string): boolean {
  const key = `${personId}|${dateStr}`;
  return Boolean(RUNTIME_ABSENCE_INTERVALS[key] && RUNTIME_ABSENCE_SHIFTS[key]);
}
const RUNTIME_SHIFT_OVERRIDES: Record<string, Shift> = {};

// Specific pass info text per shift cell ("Vak", "Bil", etc.)
const CLINIC_SHIFT_PASS_INFO: Record<string, string> = {
  [`${_pid0}|${TODAY_STR}`]: 'Vak',
  [`${_pid2}|2026-09-05`]:   'Bil',
  [`${_pid3}|2026-09-05`]:   'Vak',
  [`${_pid4}|${dateOffsetFromToday(2)}`]: 'Vak',
  [`${_pid5}|2026-09-06`]:   'Bil',
};

const SCHOOL_SHIFT_PASS_INFO: Record<string, string> = {
  [`${_pid0}|${TODAY_STR}`]: 'Morgonöppning',
  [`${_pid1}|${TODAY_STR}`]: 'Samling',
  [`${_pid2}|${TODAY_STR}`]: 'Utevistelse',
  [`${_pid3}|${TODAY_STR}`]: 'Måltider',
  [`${_pid4}|${TODAY_STR}`]: 'Hämtning och lämning',
};

// Akut: same day OR "Vak" task type
function isAkutShift(personId: string, dateStr: string, organisation: OrganisationScenario = 'clinic'): boolean {
  if (isSchoolScenario(organisation)) return false;
  if (dateStr === TODAY_STR) return true;
  return CLINIC_SHIFT_PASS_INFO[`${personId}|${dateStr}`] === 'Vak';
}

function getShiftPassInfo(personId: string, dateStr: string, organisation: OrganisationScenario = 'clinic'): string {
  const passInfo = isSchoolScenario(organisation) ? SCHOOL_SHIFT_PASS_INFO : CLINIC_SHIFT_PASS_INFO;
  return passInfo[`${personId}|${dateStr}`] ?? '';
}

const INITIAL_FILLS: ShiftFill[] = [];

// ─── Date utilities ───────────────────────────────────────────────────────────

function addDays(d: Date, n: number): Date { const r=new Date(d); r.setDate(r.getDate()+n); return r; }
function absenceSeriesKeys(personId: string, dateStr: string): string[] {
  const key = `${personId}|${dateStr}`;
  if (!RUNTIME_ABSENCE_SHIFTS[key]) return [];
  const reason = RUNTIME_ABSENCE_DAYS[key] ?? RUNTIME_ABSENCE_REASONS[key];
  const keys = [key];
  for (const direction of [-1, 1]) {
    for (let offset = direction; Math.abs(offset) <= 366; offset += direction) {
      const next = `${personId}|${toDateStr(addDays(parseDate(dateStr), offset))}`;
      if (RUNTIME_ABSENCE_DAYS[next] !== reason) break;
      if (RUNTIME_ABSENCE_SHIFTS[next]) keys.push(next);
    }
  }
  return keys.sort();
}
function monWeekStart(d: Date): Date {
  const r=new Date(d), wd=r.getDay();
  r.setDate(r.getDate()+(wd===0?-6:1-wd)); r.setHours(0,0,0,0); return r;
}
function monthStart(d: Date): Date { return new Date(d.getFullYear(),d.getMonth(),1); }
function yearStart(d: Date):  Date { return new Date(d.getFullYear(),0,1); }
function daysInMonth(y: number, m: number): number { return new Date(y,m+1,0).getDate(); }
function isWknd(d: Date): boolean { const w=d.getDay(); return w===0||w===6; }
function dayIdx(d: Date): number  { return (d.getDay()+6)%7; }
function toDateStr(d: Date): string {
  const y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0'), dd=String(d.getDate()).padStart(2,'0');
  return `${y}-${m}-${dd}`;
}
function parseDate(s: string): Date { const [y,m,d]=s.split('-').map(Number); return new Date(y,m-1,d); }
function fmtMid(d: Date): string { return `${d.getDate()} ${MTH_SHORT[d.getMonth()]}`; }
function fmtLong(d: Date): string { return `${d.getDate()} ${MTH_SHORT[d.getMonth()]} ${d.getFullYear()}`; }
function fmtDay(d: Date):  string { return `${DAY_NAMES[dayIdx(d)]} ${d.getDate()} ${MTH_SHORT[d.getMonth()]} ${d.getFullYear()}`; }
function fmtShort(d: Date): string { return `${d.getDate()}/${d.getMonth()+1}`; }
function matchesResourceNeedTimeWindow(dateStr: string, timeWindow: ResourceNeedTimeWindow): boolean {
  if (timeWindow === 'all') return true;
  if (timeWindow === 'today') return dateStr === TODAY_STR;
  const weekStart = toDateStr(monWeekStart(parseDate(TODAY_STR)));
  const nextWeekStart = toDateStr(addDays(parseDate(weekStart), 7));
  return timeWindow === 'this-week'
    ? dateStr >= weekStart && dateStr < nextWeekStart
    : dateStr >= nextWeekStart;
}

function ResourceNeedTimeWindowFilter({ value, onChange, compact = false }: {
  value: ResourceNeedTimeWindow;
  onChange: (value: ResourceNeedTimeWindow) => void;
  compact?: boolean;
}) {
  return <label className={`schema-kanban-time-window-filter${compact ? ' schema-resource-needs-time-window-filter' : ''}`}>
    Tidsfönster
    <select value={value} onChange={event => onChange(event.currentTarget.value as ResourceNeedTimeWindow)}>
      <option value="all">Alla</option>
      <option value="today">Idag</option>
      <option value="this-week">Denna vecka</option>
      <option value="after-this-week">Efter denna vecka</option>
    </select>
  </label>;
}

// ─── View column helpers ──────────────────────────────────────────────────────

function getColumns(viewStart: Date, period: PeriodType): ViewColumn[] {
  if (period==='dag')
    return [{date:viewStart,header:DAY_NAMES[dayIdx(viewStart)],subHeader:fmtShort(viewStart),isWeekend:isWknd(viewStart)}];
  if (period==='arbetsvecka')
    return Array.from({length:5},(_,i)=>{ const d=addDays(viewStart,i); return {date:d,header:DAY_NAMES[dayIdx(d)],subHeader:fmtShort(d),isWeekend:false}; });
  if (period==='sjuDagar')
    return Array.from({length:7},(_,i)=>{ const d=addDays(viewStart,i); return {date:d,header:DAY_NAMES[dayIdx(d)],subHeader:fmtShort(d),isWeekend:isWknd(d)}; });
  if (period==='femDagar') {
    const dates: ViewColumn[] = [];
    for (let date = new Date(viewStart); dates.length < 5; date = addDays(date, 1)) {
      if (!isWknd(date)) dates.push({date,header:DAY_NAMES[dayIdx(date)],subHeader:fmtShort(date),isWeekend:false});
    }
    return dates;
  }
  if (period==='vecka'||period==='period')
    return Array.from({length:7},(_,i)=>{ const d=addDays(viewStart,i); return {date:d,header:DAY_NAMES[dayIdx(d)],subHeader:fmtShort(d),isWeekend:isWknd(d)}; });
  if (period==='manad') {
    const y=viewStart.getFullYear(), m=viewStart.getMonth();
    return Array.from({length:daysInMonth(y,m)},(_,i)=>{ const d=new Date(y,m,i+1); return {date:d,header:DAY_CHARS[dayIdx(d)],subHeader:`${i+1}`,isWeekend:isWknd(d)}; });
  }
  if (period==='ar') {
    const y=viewStart.getFullYear();
    return Array.from({length:12},(_,m)=>({date:new Date(y,m,1),header:MTH_SHORT[m]}));
  }
  return [];
}
function getPeriodDates(viewStart: Date, period: PeriodType, columns: ViewColumn[]): Date[] {
  if (period !== 'ar') return columns.map(column => column.date);
  const start = yearStart(viewStart);
  const nextYear = new Date(start.getFullYear() + 1, 0, 1);
  const dates: Date[] = [];
  for (let date = start; date < nextYear; date = addDays(date, 1)) dates.push(date);
  return dates;
}
function shiftOverlapsPeriod(dateStr: string, shift: Shift, periodDates: Set<string>): boolean {
  return periodDates.has(dateStr)
    || (timeToMinutes(shift.end) <= timeToMinutes(shift.start)
      && periodDates.has(toDateStr(addDays(parseDate(dateStr), 1))));
}
function getViewType(period: PeriodType): ViewType {
  if (period==='ar') return 'year-columns';
  if (period==='manad') return 'month-columns';
  return 'day-columns';
}
function navStep(period: PeriodType, dir: 1|-1, from: Date): Date {
  if (period==='manad'){ const d=new Date(from); d.setMonth(d.getMonth()+dir); return monthStart(d); }
  if (period==='ar')   { const d=new Date(from); d.setFullYear(d.getFullYear()+dir); return yearStart(d); }
  if (period==='femDagar') {
    let next = addDays(from, dir);
    while (isWknd(next)) next = addDays(next, dir);
    return next;
  }
  if (period==='sjuDagar') return addDays(from, dir);
  const n: Record<PeriodType,number>={dag:1,arbetsvecka:7,vecka:7,period:7,manad:30,ar:365,sjuDagar:1,femDagar:1};
  return addDays(from, dir*n[period]);
}
function periodLabel(vs: Date, p: PeriodType): string {
  if (p==='dag')   return fmtDay(vs);
  if (p==='manad') return `${MTH_SHORT[vs.getMonth()]} ${vs.getFullYear()}`;
  if (p==='ar')    return `${vs.getFullYear()}`;
  const end=addDays(vs,p==='arbetsvecka'||p==='femDagar'?4:6);
  return `${fmtMid(vs)} – ${fmtLong(end)}`;
}
function initialPeriodStart(period: PeriodType, today: Date): Date {
  if (period==='manad') return monthStart(today);
  if (period==='ar') return yearStart(today);
  if (period==='sjuDagar') return addDays(today, -1);
  if (period==='femDagar') {
    const yesterday = addDays(today, -1);
    while (isWknd(yesterday)) yesterday.setDate(yesterday.getDate() + 1);
    return yesterday;
  }
  if (period==='dag') return new Date(today);
  return monWeekStart(today);
}

// ─── Shift generation ────────────────────────────────────────────────────────

function baseShift(personId: string, date: Date, passFilter: string): Shift|null {
  const cs=personId.split('').reduce((a,c)=>a+c.charCodeAt(0),0);
  const h=cs+date.getDate()*7+date.getMonth()*31;
  const wd=date.getDay();
  if ((wd===0||wd===6)&&h%5!==1) return null;
  if (wd!==0&&wd!==6&&h%10===3)  return null;
  const types: ShiftType[]=['morning','day','evening','night'];
  const t=types[h%types.length];
  if (passFilter!=='alla'&&t!==PASS_TO_SHIFT[passFilter]) return null;
  return {type:t,...SHIFT_DEFS[t]};
}
function getCellShift(personId: string, date: Date, passFilter: string): Shift|null {
  const key=`${personId}|${toDateStr(date)}`;
  if (RUNTIME_ABSENCE_SHIFTS[key]) {
    const vs=RUNTIME_ABSENCE_SHIFTS[key];
    if (passFilter!=='alla'&&vs.type!==PASS_TO_SHIFT[passFilter]) return null;
    return vs;
  }
  if (RUNTIME_SHIFT_OVERRIDES[key]) {
    const shift=RUNTIME_SHIFT_OVERRIDES[key];
    if (passFilter!=='alla'&&shift.type!==PASS_TO_SHIFT[passFilter]) return null;
    return shift;
  }
  return baseShift(personId, date, passFilter);
}
function monthShiftCount(personId: string, y: number, m: number, passFilter: string): number {
  let n=0;
  for (let i=1;i<=daysInMonth(y,m);i++) if (getCellShift(personId,new Date(y,m,i),passFilter)) n++;
  return n;
}
function heatCls(count: number, dim: number): string {
  const r=count/Math.max(1,Math.round(dim*5/7));
  if (r<=0)    return '';
  if (r<=0.25) return 'schema-heat-vlow';
  if (r<=0.5)  return 'schema-heat-low';
  if (r<=0.75) return 'schema-heat-mid';
  if (r<=0.9)  return 'schema-heat-high';
  return 'schema-heat-full';
}
function monthAbsenceCount(personId: string, y: number, m: number): number {
  const s=personId.split('').reduce((a,c)=>a+c.charCodeAt(0),0);
  const h=(s*7+m*31+y*13)%100;
  if (h<60) return 0;
  if (h<75) return 1+(h%3);
  if (h<90) return 4+(h%3);
  return 7+(h%5);
}
function isMonthPast(y: number, m: number): boolean {
  const t=new Date(TODAY_STR);
  return new Date(y,m,1)<new Date(t.getFullYear(),t.getMonth(),1);
}
function tenths(count: number, dim: number): number {
  return Math.round(Math.min(count/Math.max(1,dim),1)*10);
}
function getColorScheme(personId: string, dateStr: string, fills: ShiftFill[], vacancyKeys: string[]): ColorScheme {
  const key = `${personId}|${dateStr}`;
  if (RUNTIME_ABSENCE_SHIFTS[key]) return 'absence';
  if (fills.some(f=>f.personId===personId&&f.dateStr===dateStr)) return 'filled';
  if (vacancyKeys.includes(key)) return 'vacant';
  if (dateStr<TODAY_STR) return 'past';
  return 'normal';
}
function matchGroup(emp:{role:string;department:string;fmgGroup:string}, gid: string): boolean {
  const r=emp.role.toLowerCase(), dept=emp.department.toLowerCase(), grp=emp.fmgGroup.toLowerCase();
  if (gid==='alla')          return true;
  if (gid==='team1')         return grp.includes('team 1')||grp.includes('team1');
  if (gid==='team2')         return grp.includes('team 2')||grp.includes('team2');
  if (gid==='sjukskoterskor')return r.includes('sjukskötersk');
  if (gid==='underskotare')  return r.includes('underskötersk');
  if (gid==='lakare')        return r.includes('läkar')||r.includes('lakar');
  if (gid==='medicin')       return dept.includes('medicin');
  return false;
}

const ORGANISATION = {
  clinic: { id: 'medicinkliniken', label: 'Medicinkliniken' },
  departments: [
    { id: 'hjarta', label: 'Hjärtavdelningen' },
    { id: 'medicinmottagningen', label: 'Medicinmottagningen' },
  ],
};

const HOSPITAL_ORGANISATION = {
  id: 'norrangen-sjukhus',
  label: 'Norrängens sjukhus',
  unitId: 'akutvardsavdelningen',
  unit: 'Akutvårdsavdelningen',
  departments: [
    { id: 'akutvardsavdelningen', label: 'Akutvårdsavdelningen' },
    { id: 'medicinavdelningen', label: 'Medicinavdelningen' },
  ],
  teams: ['Team 1', 'Team 2'],
};

const CARE_ORGANISATION_ID = 'omsorgsforvaltningen';
const CARE_ALL_GROUP_ID = 'care:all';
const CARE_PERSON_BY_ID = new Map(CARE_PEOPLE.map(person => [person.id, person]));
const CARE_STAFF_BY_UNIT = new Map(CARE_UNITS.map(unit => [unit.id, CARE_PEOPLE.filter(person => person.unitId === unit.id && !person.poolKind)]));
const CARE_STAFF_POSITION = new Map([...CARE_STAFF_BY_UNIT].flatMap(([unitId, people]) => people.map((person, index) => [person.id, { unitId, index }] as const)));
function careItemUnitId(item: { personId: string; unitId?: string }): string | undefined {
  return item.unitId ?? CARE_STAFF_POSITION.get(item.personId)?.unitId;
}
function organisationIncludesItem(option: ResourceBoardOrgOption, item: { personId: string; unitId?: string }): boolean {
  return option.personIds.includes(item.personId) || Boolean(item.unitId && option.unitIds?.includes(item.unitId));
}
const CARE_REGION_LABELS = new Map(CARE_REGIONS.map(region => [region.id, region.label]));
const CARE_SUBSTITUTE_CANDIDATES: SubstituteCandidate[] = CARE_PEOPLE.filter(person => person.poolKind).map(person => ({
  id: person.id,
  name: person.name,
  role: person.role,
  category: person.poolKind === 'fixed' ? 'Fastanställd pool' : person.poolKind === 'retired' ? 'Pensionär' : 'Timanställd',
  costLevel: person.poolKind === 'fixed' ? 'Kostnadsnivå 1' : 'Kostnadsnivå 2',
  employmentType: person.poolKind === 'fixed' ? 'fastanställd' : 'timanställd',
}));
function careInvitesForRole(role: string, replied = false): ResourceOrderInvite[] {
  return CARE_SUBSTITUTE_CANDIDATES.filter(candidate => candidate.role === role).slice(0, 3).map((candidate, index) => ({
    substituteId: candidate.id, name: candidate.name, role: candidate.role,
    response: replied ? (index === 0 ? 'Tillgänglig' : index === 1 ? 'Kan inte' : 'Avvaktar') : 'Avvaktar',
  }));
}
function getCareScheduleShift(personId: string, date: Date): Shift | null {
  const position = CARE_STAFF_POSITION.get(personId);
  const unit = position ? CARE_UNIT_BY_ID.get(position.unitId) : undefined;
  if (!unit || !position) return null;
  const staffing = isWknd(date) ? unit.weekend : unit.weekday;
  const staffCount = CARE_STAFF_BY_UNIT.get(unit.id)?.length ?? 0;
  if (!staffCount) return null;
  const rotated = (position.index + Math.floor(date.getTime() / 86400000) * 7) % staffCount;
  const type: ShiftType | null = rotated < staffing.day ? 'day'
    : rotated < staffing.day + staffing.evening ? 'evening'
    : rotated < staffing.day + staffing.evening + staffing.night ? 'night' : null;
  return type ? { type, ...SHIFT_DEFS[type] } : null;
}

function careSeedHash(value: string): number {
  let hash = 2166136261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function getCareDemoBooking(subId: string, date: Date): SubBookedShift | null {
  const person = CARE_PERSON_BY_ID.get(subId);
  if (!person?.poolKind) return null;
  const dateStr = toDateStr(date);
  // Ett synligt bokat pass i den aktuella exempelveckan.
  if (subId === 'care-1948' && dateStr === '2026-12-05') {
    return { dateStr, start: '08:00', end: '17:00' };
  }
  const rate = person.poolKind === 'fixed' ? 40 : person.poolKind === 'hourly' ? 15 : 8;
  if (careSeedHash(`${subId}|booking|${dateStr}`) % 1000 >= rate) return null;
  const shiftType: ShiftType = (['day', 'day', 'evening', 'night'] as ShiftType[])[careSeedHash(`${subId}|booking-shift|${dateStr}`) % 4];
  return { dateStr, start: SHIFT_DEFS[shiftType].start, end: SHIFT_DEFS[shiftType].end };
}

function careWorkplace(personId: string, unitId?: string): string {
  return CARE_UNIT_BY_ID.get(unitId ?? CARE_STAFF_POSITION.get(personId)?.unitId ?? '')?.name ?? 'Omsorgsenhet';
}

function seriesShiftBounds(dateStr: string, shift: Shift): { start: number; end: number } {
  const [year, month, day] = dateStr.split('-').map(Number);
  const dayStart = Date.UTC(year, month - 1, day) / 60000;
  const start = dayStart + timeMinutes(shift.start);
  let end = dayStart + timeMinutes(shift.end);
  if (end <= start) end += 1440;
  return { start, end };
}

function seriesTargetsFromNeeds(needs: ResourceNeed[]): PassSeriesTarget[] {
  return needs.map(need => ({
    personId: need.personId, personName: need.personName, role: need.role, seriesId: need.seriesId,
    unitId: careItemUnitId(need) ?? '',
    dateStr: need.dateStr, shift: need.shift, needId: need.id,
    source: need.source, reason: need.reason,
  })).sort((a, b) => a.dateStr.localeCompare(b.dateStr) || a.shift.start.localeCompare(b.shift.start));
}

function collapseCareNeedSeries(needs: ResourceNeed[]): ResourceNeed[] {
  const seen = new Set<string>();
  return needs.filter(need => {
    if (!need.seriesId) return true;
    if (seen.has(need.seriesId)) return false;
    seen.add(need.seriesId);
    return true;
  });
}

function nearbySeriesNeeds(seed: ResourceNeed, needs: ResourceNeed[]): ResourceNeed[] {
  const unitId = CARE_STAFF_POSITION.get(seed.personId)?.unitId;
  const day = (dateStr: string) => seriesShiftBounds(dateStr, seed.shift).start / 1440;
  const samePerson = needs.filter(need => need.status === 'Öppet' && !need.workflowStatus
    && need.personId === seed.personId && need.role === seed.role
    && careItemUnitId(need) === unitId)
    .sort((a, b) => a.dateStr.localeCompare(b.dateStr) || a.shift.start.localeCompare(b.shift.start));
  const selected = [seed];
  for (const direction of [-1, 1]) {
    let last = seed;
    for (const need of direction < 0 ? [...samePerson].reverse() : samePerson) {
      if (direction < 0 ? need.dateStr >= last.dateStr : need.dateStr <= last.dateStr) continue;
      if (Math.abs(day(need.dateStr) - day(last.dateStr)) > 3) continue;
      selected.push(need);
      last = need;
    }
  }
  return selected.sort((a, b) => a.dateStr.localeCompare(b.dateStr) || a.shift.start.localeCompare(b.shift.start));
}

interface CareSeedAbsence { personId: string; dateStr: string; shift: Shift; reason: AbsenceReason; }

// SKR:s personalstatistik för 2025: sjukfrånvaro på minst 30 dagar var 6,5 %
// för undersköterskor, 5,2 % för vårdbiträden och 4,2 % för sjuksköterskor.
// Vi lägger till korta sjukperioder och ett fåtal VAB/semester för prototypen.
function careLongAbsencePermille(role: string): number {
  if (role === 'Undersköterska' || role === 'Skötare') return 65;
  if (role === 'Vårdbiträde') return 52;
  if (role === 'Sjuksköterska') return 42;
  if (role === 'Stödassistent' || role === 'Stödpedagog') return 59;
  if (role === 'Personlig assistent') return 55;
  return 35;
}

function createCareSeedAbsences(): { entries: CareSeedAbsence[]; days: Record<string, AbsenceReason> } {
  const today = parseDate(TODAY_STR);
  const entries = new Map<string, CareSeedAbsence>();
  const days: Record<string, AbsenceReason> = {};
  const staff = CARE_PEOPLE.filter(person => !person.poolKind);
  const dates = Array.from({ length: 78 }, (_, index) => addDays(today, index - 7));
  const longTermIds = new Set(staff.filter(person =>
    careSeedHash(`${person.id}|long`) % 1000 < careLongAbsencePermille(person.role)).map(person => person.id));

  staff.forEach(person => {
    dates.forEach(date => {
      const dateStr = toDateStr(date);
      const threeDayPeriod = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000 / 3);
      const sick = longTermIds.has(person.id) || careSeedHash(`${person.id}|sick|${threeDayPeriod}`) % 1000 < 25;
      const vab = !sick && careSeedHash(`${person.id}|vab|${threeDayPeriod}`) % 1000 < 8;
      if (!sick && !vab) return;
      const key = `${person.id}|${dateStr}`;
      const reason = sick ? 'Sjuk' : 'VAB';
      days[key] = reason;
      const shift = getCareScheduleShift(person.id, date);
      if (shift) entries.set(key, { personId: person.id, dateStr, shift, reason });
    });
  });

  // Sammanhängande planerad ledighet i två framtida perioder, spridd över enheter.
  CARE_UNITS.filter(unit => !unit.poolKind && !['ledning', 'bemanning'].includes(unit.service)).forEach((unit, unitIndex) => {
    const people = CARE_STAFF_BY_UNIT.get(unit.id)?.filter(person => !longTermIds.has(person.id)) ?? [];
    if (!people.length) return;
    [0, 1].forEach(period => {
      if (period === 1 && unitIndex % 2 !== 0) return;
      const options = Array.from({ length: 8 }, (_, offset) => (period === 0 ? 21 : 46) + offset).flatMap(startOffset => {
        const leaveDates = Array.from({ length: 6 }, (_, offset) => addDays(today, startOffset + offset));
        return people.map(person => {
          const shifts = leaveDates.map(date => getCareScheduleShift(person.id, date));
          let consecutive = 0;
          let longestRun = 0;
          shifts.forEach(shift => { consecutive = shift ? consecutive + 1 : 0; longestRun = Math.max(longestRun, consecutive); });
          return { person, leaveDates, shifts, longestRun };
        });
      });
      const bestRun = Math.max(...options.map(option => option.longestRun));
      const bestOptions = options.filter(option => option.longestRun === bestRun);
      const selected = bestOptions[careSeedHash(`${unit.id}|person|${period}`) % bestOptions.length];
      selected?.shifts.forEach((shift, offset) => {
        const dateStr = toDateStr(selected.leaveDates[offset]);
        const key = `${selected.person.id}|${dateStr}`;
        days[key] = 'Semester';
        if (shift) entries.set(key, { personId: selected.person.id, dateStr, shift, reason: 'Semester' });
      });
    });
  });

  return { entries: [...entries.values()], days };
}

const { entries: CARE_SEED_ABSENCES, days: CARE_SEED_ABSENCE_DAYS } = createCareSeedAbsences();
Object.assign(RUNTIME_ABSENCE_DAYS, CARE_SEED_ABSENCE_DAYS);
CARE_SEED_ABSENCES.forEach(({ personId, dateStr, shift, reason }) => {
  const key = `${personId}|${dateStr}`;
  RUNTIME_ABSENCE_SHIFTS[key] = shift;
  RUNTIME_ABSENCE_REASONS[key] = reason;
});

// Ett synligt exempel på frånvaro under endast en del av ett dagpass på första boendet.
const CARE_PARTIAL_ABSENCE_EXAMPLE = [1, 2, 3, 4, 5, 6].flatMap(offset => {
  const dateStr = dateOffsetFromToday(offset);
  return (CARE_STAFF_BY_UNIT.get(CARE_UNITS.find(unit => !unit.poolKind)?.id ?? '') ?? []).flatMap(person => {
    const shift = getCareScheduleShift(person.id, parseDate(dateStr));
    return shift?.type === 'day' && !CARE_SEED_ABSENCES.some(entry => entry.personId === person.id && entry.dateStr === dateStr)
      ? [{ personId: person.id, dateStr, shift }] : [];
  });
})[0];
if (CARE_PARTIAL_ABSENCE_EXAMPLE) {
  const { personId, dateStr, shift } = CARE_PARTIAL_ABSENCE_EXAMPLE;
  const key = `${personId}|${dateStr}`;
  RUNTIME_ABSENCE_SHIFTS[key] = shift;
  RUNTIME_ABSENCE_REASONS[key] = 'VAB';
  RUNTIME_ABSENCE_DAYS[key] = 'VAB';
  RUNTIME_ABSENCE_INTERVALS[key] = { start: '10:00', end: '14:00' };
}
const CARE_SAME_DAY_AVAILABILITY_EXAMPLE: SubAvailability = { startH: 18, startM: 0, endH: 22, endM: 0 };

function createCareAbsenceNeeds(): ResourceNeed[] {
  const today = TODAY_STR;
  return CARE_UNITS.filter(unit => !unit.poolKind && !['ledning', 'bemanning'].includes(unit.service))
    .filter((_, index) => index % 3 === 0)
    .flatMap(unit => {
      const unitAbsences = CARE_SEED_ABSENCES.filter(entry => CARE_STAFF_POSITION.get(entry.personId)?.unitId === unit.id);
      const near = unitAbsences.find(entry => entry.reason === 'Sjuk' && entry.dateStr >= today && entry.dateStr <= dateOffsetFromToday(6));
      const planned = unitAbsences.find(entry => entry.reason === 'Semester' && entry.dateStr >= dateOffsetFromToday(18));
      const episode = (first: CareSeedAbsence | undefined, maxDays: number) => first
        ? unitAbsences.filter(entry => entry.personId === first.personId && entry.reason === first.reason
          && entry.dateStr >= first.dateStr && entry.dateStr <= toDateStr(addDays(parseDate(first.dateStr), maxDays)))
        : [];
      return [...episode(near, 3), ...episode(planned, 6)].map(entry => {
        const person = CARE_PEOPLE.find(item => item.id === entry.personId)!;
        return {
          id: `care-absence-${entry.personId}-${entry.dateStr}`,
          personId: entry.personId,
          personName: person.name,
          role: person.role,
          dateStr: entry.dateStr,
          shift: entry.shift,
          reason: entry.reason,
          source: 'frånvaro' as const,
          status: 'Öppet' as const,
          createdBy: 'Enheten',
          handledBy: 'Central bemanning',
        };
      });
    });
}

const DEFAULT_NO_REPLACEMENT_KEYS = (() => {
  const activeNeedKeys = new Set(createCareAbsenceNeeds().map(need => `${need.personId}|${need.dateStr}`));
  const chosenUnits = new Set<string>();
  return CARE_SEED_ABSENCES.filter(entry => entry.dateStr >= TODAY_STR && entry.dateStr <= dateOffsetFromToday(14))
    .filter(entry => !activeNeedKeys.has(`${entry.personId}|${entry.dateStr}`))
    .filter(entry => {
      const unitId = CARE_STAFF_POSITION.get(entry.personId)?.unitId;
      if (!unitId || chosenUnits.has(unitId)) return false;
      chosenUnits.add(unitId);
      return true;
    }).slice(0, 4).map(entry => `${entry.personId}|${entry.dateStr}`);
})();
function loadNoReplacementKeys(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(NO_REPLACEMENT_STORAGE_KEY) ?? JSON.stringify(DEFAULT_NO_REPLACEMENT_KEYS));
    return new Set(Array.isArray(saved) ? saved.filter((key): key is string => typeof key === 'string') : []);
  } catch { return new Set(DEFAULT_NO_REPLACEMENT_KEYS); }
}

const CARE_DEMO_MESSAGE_NEEDS = createCareAbsenceNeeds()
  .filter(need => careItemUnitId(need) === CARE_UNITS.find(unit => !unit.poolKind)?.id)
  .slice(0, 2);

function initialCareMessageActivities(): Record<string, CaseActivity[]> {
  return Object.fromEntries(CARE_DEMO_MESSAGE_NEEDS.map((need, index) => [need.id, [{
    id: -(index + 10), type: 'message' as const,
    author: index === 0 ? 'Enheten' : 'Central bemanning',
    initials: index === 0 ? 'EN' : 'CB',
    time: index === 0 ? 'Igår' : 'Idag 08:15',
    text: index === 0 ? 'Vi behöver en ersättare under hela passet.' : 'Jag följer upp bemanningen för det här passet.',
  }]]));
}

const SCHOOL_ORGANISATION = {
  id: 'rektorsomrade', label: 'Rektorsområde Väster',
  preschools: [
    { id: 'solglantan', label: 'Förskolan Solgläntan', departments: ['Ekorren', 'Fjärilen'] },
    { id: 'skogsbrynet', label: 'Förskolan Skogsbrynet', departments: ['Myran', 'Kotten'] },
  ],
};

const ACTIVITIES_BY_ORGANISATION = {
  clinic: ['Patientmottagning', 'Omvårdnad'],
  school: ['Pedagogisk verksamhet', 'Måltider och utevistelse'],
};

const PRESCHOOL_ACTIVITY_TYPES: Record<ActivityKind, { label: string; className: string }> = {
  pedagogical: { label: 'Pedagogisk verksamhet', className: 'schema-activity-type-pedagogical' },
  outdoors: { label: 'Utevistelse', className: 'schema-activity-type-outdoors' },
  meals: { label: 'Måltider', className: 'schema-activity-type-meals' },
  rest: { label: 'Vila och återhämtning', className: 'schema-activity-type-rest' },
};
const HOSPITAL_ACTIVITY_TYPES: Record<ActivityKind, { label: string; className: string }> = {
  pedagogical: { label: 'Rapport och överlämning', className: 'schema-activity-type-pedagogical' },
  outdoors: { label: 'Patientrond och bedömning', className: 'schema-activity-type-outdoors' },
  meals: { label: 'Läkemedelshantering', className: 'schema-activity-type-meals' },
  rest: { label: 'Omvårdnad och dokumentation', className: 'schema-activity-type-rest' },
};
const CARE_ACTIVITY_TYPES: Record<ActivityKind, { label: string; className: string }> = {
  pedagogical: { label: 'Avstämning och överlämning', className: 'schema-activity-type-pedagogical' },
  outdoors: { label: 'Insatser och samordning', className: 'schema-activity-type-outdoors' },
  meals: { label: 'Stöd och uppföljning', className: 'schema-activity-type-meals' },
  rest: { label: 'Dokumentation', className: 'schema-activity-type-rest' },
};
const CARE_ACTIVITY_ABBREVIATIONS: Record<ActivityKind, string> = {
  pedagogical: 'Avstä', outdoors: 'Insat', meals: 'Uppfö', rest: 'Dokum',
};
const HOSPITAL_ACTIVITY_ABBREVIATIONS: Record<ActivityKind, string> = {
  pedagogical: 'Rapp.', outdoors: 'Rond.', meals: 'Läkem', rest: 'Omvår',
};
const PRESCHOOL_ACTIVITY_ABBREVIATIONS: Record<ActivityKind, string> = {
  pedagogical: 'Pedag', outdoors: 'Utevi', meals: 'Målti', rest: 'Vila.',
};
const PRESCHOOL_ACTIVITY_FILTERS: Array<{ id: ActivityFilterKind; label: string }> = [
  ...Object.entries(PRESCHOOL_ACTIVITY_TYPES).map(([id, type]) => ({ id: id as ActivityKind, label: type.label })),
];
const HOSPITAL_ACTIVITY_FILTERS: Array<{ id: ActivityFilterKind; label: string }> = [
  ...Object.entries(HOSPITAL_ACTIVITY_TYPES).map(([id, type]) => ({ id: id as ActivityKind, label: type.label })),
];
const CARE_ACTIVITY_FILTERS: Array<{ id: ActivityFilterKind; label: string }> = [
  ...Object.entries(CARE_ACTIVITY_TYPES).map(([id, type]) => ({ id: id as ActivityKind, label: type.label })),
];
const INITIAL_REMAINING_PASSES: RemainingPass[] = [
  {
    id: 'remaining-pass-fjarilen',
    dateStr: TODAY_STR,
    unitId: 'solglantan-avdelning-2',
    unit: 'Förskolan Solgläntan · Avdelning Fjärilen',
    shift: { type: 'day', start: '07:00', end: '15:30' },
    activities: [
      { id: 'remaining-pass-fjarilen-activity-1', employeeId: 'remaining-pass-fjarilen', dateStr: TODAY_STR, kind: 'pedagogical', label: PRESCHOOL_ACTIVITY_TYPES.pedagogical.label, start: '07:30', end: '11:30' },
      { id: 'remaining-pass-fjarilen-activity-2', employeeId: 'remaining-pass-fjarilen', dateStr: TODAY_STR, kind: 'outdoors', label: PRESCHOOL_ACTIVITY_TYPES.outdoors.label, start: '12:30', end: '15:30' },
    ],
  },
  {
    id: 'remaining-pass-myran',
    dateStr: TODAY_STR,
    unitId: 'skogsbrynet-avdelning-1',
    unit: 'Förskolan Skogsbrynet · Avdelning Myran',
    shift: { type: 'day', start: '08:00', end: '16:30' },
    activities: [
      { id: 'remaining-pass-myran-activity-1', employeeId: 'remaining-pass-myran', dateStr: TODAY_STR, kind: 'meals', label: PRESCHOOL_ACTIVITY_TYPES.meals.label, start: '11:30', end: '12:30' },
      { id: 'remaining-pass-myran-activity-2', employeeId: 'remaining-pass-myran', dateStr: TODAY_STR, kind: 'pedagogical', label: PRESCHOOL_ACTIVITY_TYPES.pedagogical.label, start: '13:00', end: '16:00' },
    ],
  },
];

function isSchoolScenario(organisation: OrganisationScenario): boolean {
  return organisation !== 'clinic';
}

function internalCandidateId(personId: string): string {
  return `employee:${personId}`;
}

function isSelfAvailablePreschoolEmployee(employeeIndex: number, date: Date): boolean {
  if (isWknd(date)) return false;
  const weekdayIndex = date.getDay() - 1;
  return employeeIndex % 5 === weekdayIndex;
}

function getPreschoolDayPattern(employeeIndex: number, date: Date): PreschoolDayPattern | null {
  if (isWknd(date) || isSelfAvailablePreschoolEmployee(employeeIndex, date)) return null;
  const templates: PreschoolDayPattern[] = [
    {
      shift: { type: 'day', start: '07:00', end: '16:30' },
      activities: [
        { kind: 'pedagogical', start: '07:00', end: '12:00' },
        { kind: 'outdoors', start: '12:00', end: '16:30' },
      ],
    },
    {
      shift: { type: 'day', start: '07:30', end: '17:00' },
      activities: [
        { kind: 'outdoors', start: '07:30', end: '12:30' },
        { kind: 'pedagogical', start: '12:30', end: '17:00' },
      ],
    },
    {
      shift: { type: 'day', start: '08:00', end: '16:30' },
      activities: [
        { kind: 'meals', start: '08:00', end: '12:30' },
        { kind: 'rest', start: '12:30', end: '16:30' },
      ],
    },
    {
      shift: { type: 'day', start: '07:00', end: '15:30' },
      activities: [
        { kind: 'pedagogical', start: '07:00', end: '15:30' },
      ],
    },
  ];
  return templates[(employeeIndex + date.getDate()) % templates.length];
}

function getPreschoolActivities(employeeId: string, employeeIndex: number, date: Date): ScheduleActivity[] {
  const pattern = getPreschoolDayPattern(employeeIndex, date);
  if (!pattern) return [];
  const dateStr = toDateStr(date);
  return pattern.activities.map((activity, index) => ({
    ...activity,
    id: `${employeeId}|${dateStr}|activity-${index + 1}`,
    employeeId,
    dateStr,
    label: PRESCHOOL_ACTIVITY_TYPES[activity.kind].label,
  }));
}

function formatActivityTime(minutes: number): string {
  const bounded = Math.max(0, Math.min(1440, minutes));
  return `${String(Math.floor(bounded / 60)).padStart(2, '0')}:${String(bounded % 60).padStart(2, '0')}`;
}

function getHospitalActivities(employeeId: string, date: Date, shift: Shift, activityTypes = HOSPITAL_ACTIVITY_TYPES): ScheduleActivity[] {
  const start = timeToMinutes(shift.start);
  const rawEnd = timeToMinutes(shift.end);
  const overnight = rawEnd <= start;
  const visibleEnd = overnight ? rawEnd + 1440 : rawEnd;
  const duration = Math.max(0, visibleEnd - start);
  if (!duration) return [];
  const dateStr = toDateStr(date);
  const kinds: ActivityKind[] = ['pedagogical', 'outdoors', 'meals', 'rest'];
  const segments = overnight ? 1 : (employeeId.charCodeAt(0) + date.getDate()) % 2 === 0 ? 2 : 1;
  return Array.from({ length: segments }, (_, index) => {
    const segmentStart = Math.min(start + Math.round(duration * index / segments), 1440);
    const segmentEnd = Math.min(start + Math.round(duration * (index + 1) / segments), 1440);
    const kind = kinds[(index + (date.getDate() % kinds.length)) % kinds.length];
    return {
      id: `${employeeId}|${dateStr}|hospital-activity-${index + 1}`,
      employeeId,
      dateStr,
      kind,
      label: activityTypes[kind].label,
      start: formatActivityTime(segmentStart),
      end: formatActivityTime(overnight && index === segments - 1 ? visibleEnd - 1440 : segmentEnd),
    };
  });
}

function seedForwardPreschoolAbsences(): void {
  // Keep a few future examples while leaving other employees without upcoming vacancies.
  const examples = [
    { employeeIndex: 2, firstOffset: 1 },
    { employeeIndex: 12, firstOffset: 5 },
    { employeeIndex: 16, firstOffset: 9 },
  ];

  REPLACED_PAST_PRESCHOOL_ABSENCE_KEYS.forEach(key => {
    delete RUNTIME_ABSENCE_SHIFTS[key];
    delete RUNTIME_ABSENCE_REASONS[key];
    delete RUNTIME_ABSENCE_DAYS[key];
  });

  examples.forEach(({ employeeIndex, firstOffset }) => {
    const employee = persons[employeeIndex];
    if (!employee) return;
    for (let offset = firstOffset; offset < firstOffset + 8; offset += 1) {
      const date = addDays(parseDate(TODAY_STR), offset);
      const schedule = getPreschoolDayPattern(employeeIndex, date);
      if (!schedule) continue;
      const key = `${employee.id}|${toDateStr(date)}`;
      if (RUNTIME_ABSENCE_REASONS[key]) continue;
      RUNTIME_ABSENCE_SHIFTS[key] = getCellShift(employee.id, date, 'alla') ?? schedule.shift;
      RUNTIME_ABSENCE_REASONS[key] = 'Sjuk';
      RUNTIME_ABSENCE_DAYS[key] = 'Sjuk';
      break;
    }
  });
}

seedForwardPreschoolAbsences();

const CARE_ROLES = [
  'Sjuksköterska', 'Undersköterska', 'Läkare', 'Fysioterapeut', 'Vårdadministratör',
  'Sjuksköterska', 'Undersköterska', 'Läkare', 'Medicinsk sekreterare', 'Arbetsterapeut',
  'Sjuksköterska', 'Undersköterska', 'Läkare', 'Sjuksköterska', 'Vårdadministratör',
  'Sjuksköterska', 'Undersköterska', 'Läkare', 'Medicinsk sekreterare', 'Fysioterapeut',
];

const HOSPITAL_ROLES = [
  'Sjuksköterska', 'Undersköterska', 'Läkare', 'Undersköterska', 'Sjuksköterska',
  'Vårdadministratör', 'Sjuksköterska', 'Undersköterska', 'Läkare', 'Undersköterska',
  'Sjuksköterska', 'Medicinsk sekreterare', 'Undersköterska', 'Sjuksköterska', 'Läkare',
  'Undersköterska', 'Fysioterapeut', 'Sjuksköterska', 'Undersköterska', 'Sjuksköterska',
];

const PRESCHOOL_ROLES = [
  'Förskollärare', 'Barnskötare', 'Barnskötare', 'Förskollärare', 'Barnskötare',
  'Förskollärare', 'Barnskötare', 'Barnskötare', 'Förskollärare', 'Barnskötare',
  'Förskollärare', 'Barnskötare', 'Barnskötare', 'Förskollärare', 'Barnskötare',
  'Förskollärare', 'Barnskötare', 'Barnskötare', 'Förskollärare', 'Barnskötare',
];

const ROLE_COMPETENCIES: Record<string, string[]> = {
  'Sjuksköterska': ['Läkemedel', 'HLR', 'Medicinsk omvårdnad'],
  'Undersköterska': ['Omvårdnad', 'Förflyttning', 'Demens'],
  'Läkare': ['Akut bedömning', 'Läkemedel', 'HLR'],
  'Fysioterapeut': ['Rehabilitering', 'Förflyttning', 'Fallprevention'],
  'Arbetsterapeut': ['Rehabilitering', 'Hjälpmedel', 'Aktivitetsbedömning'],
  'Vårdadministratör': ['Patientadministration', 'Journalsystem', 'Vårddokumentation'],
  'Medicinsk sekreterare': ['Patientadministration', 'Journalsystem', 'Medicinsk terminologi'],
};

function getEmployeeCompetencies(role: string): string[] {
  return ROLE_COMPETENCIES[role] ?? ['Grundkompetens'];
}

// A small, stable pool of employees used by the prototype to illustrate pool staffing.
const POOL_PERSON_INDICES = new Set([1, 6, 12, 17]);

function hasPoolDuty(personIndex: number, date: Date): boolean {
  if (!POOL_PERSON_INDICES.has(personIndex)) return false;
  return (date.getDate() + date.getMonth() + personIndex) % 3 !== 1;
}

// ─── Substitute availability ──────────────────────────────────────────────────

function genSubAvailability(subId: string, date: Date): SubAvailability|null {
  const carePersonId = subId.startsWith('employee:care-') ? subId.slice('employee:'.length) : subId.startsWith('care-') ? subId : null;
  if (carePersonId) {
    const person = CARE_PERSON_BY_ID.get(carePersonId);
    if (!person) return null;
    const dateStr = toDateStr(date);
    const availabilityDraw = careSeedHash(`${carePersonId}|available|${dateStr}`) % 1000;
    if (!person.poolKind) {
      // Bara en liten del av ordinarie personal har anmält intresse för extrapass.
      if (!person.available || availabilityDraw >= 160) return null;
    } else {
      const poolRate = person.poolKind === 'fixed' ? 160 : person.poolKind === 'hourly' ? 70 : 40;
      if (availabilityDraw >= poolRate) return null;
    }
    const window = careSeedHash(`${carePersonId}|window|${dateStr}`) % 10;
    if (window === 0) return { startH: 22, startM: 0, endH: 7, endM: 0 };
    if (window < 3) return { startH: 14, startM: 0, endH: 23, endM: 0 };
    return { startH: 7, startM: 0, endH: 17, endM: 0 };
  }
  const h=subId.split('').reduce((a,c)=>a+c.charCodeAt(0),0);
  const dv=h+date.getDate()*17+date.getMonth()*31+(date.getDay()||7)*5;
  const wd=date.getDay();
  const isWkd=wd===0||wd===6;
  if (isWkd&&dv%5!==0) return null;
  if (!isWkd&&dv%7===3) return null;
  return {
    startH: 6+(dv%5),
    startM: (dv%4)*15,
    endH:   14+((dv*3)%9),
    endM:   ((dv*11)%4)*15,
  };
}
function substituteAvailabilityKey(subId: string, dateStr: string): string {
  return `${subId}|${dateStr}`;
}
function getSubAvailability(
  subId: string,
  date: Date,
  overrides: SubstituteAvailabilityOverrides = {},
  absences: SubstituteAbsences = {},
): SubAvailability | null {
  const key = substituteAvailabilityKey(subId, toDateStr(date));
  if (absences[key]) return null;
  if (getCareDemoBooking(subId, date)) return null;
  if (Object.prototype.hasOwnProperty.call(overrides, key)) return overrides[key];
  return genSubAvailability(subId, date);
}
function timeMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}
function getCandidateBlockedIntervals(
  subId: string,
  date: Date,
  bookings: SubBookedShift[] = [],
  availabilityOverrides: SubstituteAvailabilityOverrides = {},
): CandidateBlockedInterval[] {
  const dayNumber = (value: Date) => Math.floor(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()) / 86400000);
  const targetDay = dayNumber(date);
  const targetStart = targetDay * 1440;
  const intervals: CandidateBlockedInterval[] = (SUB_DECLARED_UNAVAILABLE_TIMES[subId] ?? [])
    .filter(window => window.weekday === date.getDay())
    .map(window => {
      const startMinute = timeMinutes(window.start);
      const rawEnd = timeMinutes(window.end);
      return { startMinute, endMinute: rawEnd <= startMinute ? rawEnd + 1440 : rawEnd, reason: 'Ej tillgänglig tid' };
    })
    .map(interval => ({ ...interval, endMinute: Math.min(interval.endMinute, 1440) }))
    .filter(interval => interval.endMinute > interval.startMinute);

  const dateStr = toDateStr(date);
  if (CARE_PERSON_BY_ID.get(subId)?.poolKind
    && !bookings.some(booking => booking.dateStr === dateStr)
    && !getCareDemoBooking(subId, date)
    && !getSubAvailability(subId, date, availabilityOverrides)
    && !carriesAvailabilityToNextDay(getSubAvailability(subId, addDays(date, -1), availabilityOverrides))) {
    if (careSeedHash(`${subId}|unavailable|${dateStr}`) % 1000 < 38) {
      const windows = [[7, 11], [10, 14], [14, 18], [18, 22]];
      const [startHour, endHour] = windows[careSeedHash(`${subId}|unavailable-window|${dateStr}`) % windows.length];
      intervals.push({ startMinute: startHour * 60, endMinute: endHour * 60, reason: 'Ej tillgänglig tid' });
    }
  }

  bookings.forEach(booking => {
    const bookingDate = parseDate(booking.dateStr);
    const bookingDay = dayNumber(bookingDate);
    const startMinute = timeMinutes(booking.start);
    const rawEnd = timeMinutes(booking.end);
    const duration = rawEnd <= startMinute ? rawEnd + 1440 - startMinute : rawEnd - startMinute;
    const restStart = bookingDay * 1440 + startMinute + duration;
    const restEnd = restStart + 11 * 60;
    const start = Math.max(0, restStart - targetStart);
    const end = Math.min(1440, restEnd - targetStart);
    if (end > start) intervals.push({ startMinute: start, endMinute: end, reason: 'Dygnsvila (11 timmar)' });
  });
  return intervals.sort((a, b) => a.startMinute - b.startMinute);
}
function candidateHasRestConflict(
  subId: string,
  date: Date,
  shift: Shift,
  bookings: SubBookedShift[] = [],
  availabilityOverrides: SubstituteAvailabilityOverrides = {},
): boolean {
  const shiftStart = timeMinutes(shift.start);
  const rawEnd = timeMinutes(shift.end);
  const shiftEnd = rawEnd <= shiftStart ? rawEnd + 1440 : rawEnd;
  const intervals = [
    ...getCandidateBlockedIntervals(subId, date, bookings, availabilityOverrides),
    ...(shiftEnd > 1440 ? getCandidateBlockedIntervals(subId, addDays(date, 1), bookings, availabilityOverrides).map(interval => ({ ...interval, startMinute: interval.startMinute + 1440, endMinute: interval.endMinute + 1440 })) : []),
  ];
  return intervals.some(interval => Math.max(shiftStart, interval.startMinute) < Math.min(shiftEnd, interval.endMinute));
}
function normalizeFilterValues(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(item => typeof item === 'string' ? item : (item as { id?: unknown })?.id)
    .filter((item): item is string => typeof item === 'string');
}
function preserveStringArrayWhenUnchanged(current: string[], next: string[]): string[] {
  return current.length === next.length && current.every((value, index) => value === next[index]) ? current : next;
}
function isSubstituteBooked(subId: string, dateStr: string): boolean {
  return (SUB_BOOKED_SHIFTS[subId] ?? []).some(booking => booking.dateStr === dateStr)
    || Boolean(getCareDemoBooking(subId, parseDate(dateStr)));
}
function subAvailPct(avail: SubAvailability, shift: Shift): number {
  const [sH,sM]=shift.start.split(':').map(Number);
  const [eH,eM]=shift.end.split(':').map(Number);
  const shiftStart=sH*60+sM;
  const shiftEnd=(eH*60+eM) <= shiftStart ? eH*60+eM+1440 : eH*60+eM;
  const dur=shiftEnd-shiftStart;
  if (dur<=0) return 0;
  const aStart=avail.startH*60+avail.startM;
  const aEnd=(avail.endH*60+avail.endM) <= aStart ? avail.endH*60+avail.endM+1440 : avail.endH*60+avail.endM;
  return Math.round(Math.max(0,Math.min(aEnd,shiftEnd)-Math.max(aStart,shiftStart))/dur*100);
}
function subAvailabilityDurationPct(avail: SubAvailability): number {
  const start=avail.startH*60+avail.startM;
  const rawEnd=avail.endH*60+avail.endM;
  const end=rawEnd <= start ? rawEnd+1440 : rawEnd;
  return Math.round((end-start)/1440*100);
}
function getAvailableSubs(
  shift: Shift,
  date: Date,
  flexibilityHours = 1,
  overrides: SubstituteAvailabilityOverrides = {},
  absences: SubstituteAbsences = {},
  candidates: SubstituteCandidate[] = SUBSTITUTE_CANDIDATES,
): SubstituteCandidate[] {
  const [sH,sM]=shift.start.split(':').map(Number);
  const [eH,eM]=shift.end.split(':').map(Number);
  const shiftStart=sH*60+sM;
  const shiftEnd=(eH*60+eM) <= shiftStart ? eH*60+eM+1440 : eH*60+eM;
  const requiredMinutes=Math.max(0, shiftEnd-shiftStart-flexibilityHours*60);
  return candidates.filter(sub => {
    if (isSubstituteBooked(sub.id, toDateStr(date))) return false;
    if (CARE_PERSON_BY_ID.get(sub.id)?.poolKind) {
      const previousBooking = getCareDemoBooking(sub.id, addDays(date, -1));
      if (candidateHasRestConflict(sub.id, date, shift, previousBooking ? [previousBooking] : [], overrides)) return false;
    }
    const a=getSubAvailability(sub.id, date, overrides, absences);
    if (!a) return false;
    const availableStart=a.startH*60+a.startM;
    const availableEnd=a.endH*60+a.endM <= availableStart ? a.endH*60+a.endM+1440 : a.endH*60+a.endM;
    const overlap=Math.max(0, Math.min(availableEnd, shiftEnd)-Math.max(availableStart, shiftStart));
    return overlap >= requiredMinutes;
  });
}
function availPctCls(pct: number): string {
  const r=Math.max(0,Math.min(100,Math.round(pct/10)*10));
  return `schema-avail-pct-${r}`;
}
function fmtAvailTime(a: SubAvailability): string {
  const p=(n:number)=>String(n).padStart(2,'0');
  return `${p(a.startH)}:${p(a.startM)}–${p(a.endH)}:${p(a.endM)}`;
}

// Higher score = more suitable. Factors: availability overlap, remaining tracked hours, no conflict.
function suitabilityScore(
  subId: string,
  date: Date,
  shift: Shift,
  overrides: SubstituteAvailabilityOverrides = {},
  absences: SubstituteAbsences = {},
): number {
  const avail   = getSubAvailability(subId, date, overrides, absences);
  const pct     = avail ? subAvailPct(avail, shift) : 0;
  const details = SUB_DETAILS[subId];
  const candidate = SUBSTITUTE_CANDIDATES.find(item => item.id === subId);
  const workloadCapacity = candidate && isHourlyCandidate(candidate)
    ? (LAS_MAX_HOURS - candidateLasHours(candidate.id)) / LAS_MAX_HOURS
    : candidate && isPermanentCandidate(candidate)
      ? (ATL_MAX_HOURS - candidateAtlHours(candidate.id, details)) / ATL_MAX_HOURS
      : 0;
  const booked  = isSubstituteBooked(subId, toDateStr(date));
  return pct + workloadCapacity * 10 - (booked ? 200 : 0);
}

function candidateRankScore(candidate: SubstituteCandidate, date: Date, shift: Shift, overrides: SubstituteAvailabilityOverrides, absences: SubstituteAbsences): number {
  const costPreference = candidate.costLevel === 'Gratis' ? 12
    : candidate.costLevel === 'Kostnadsnivå 1' ? 8
      : candidate.costLevel === 'Kostnadsnivå 2' ? 4 : 0;
  return suitabilityScore(candidate.id, date, shift, overrides, absences) + costPreference;
}

// ─── Shift cell sub-components ────────────────────────────────────────────────

function ShiftDayCell({ shift, color, passInfo, isAkut, orderedBy, orderStatus, orderHandledBy, resourceNeedMode = false, resourceNeedCreatedBy, resourceNeedSource, resourceNeedDisplayStatus, resourceNeedHandler, assignmentFailure, overnightContinuation = false }: { shift: Shift; color: ColorScheme; passInfo?: string; isAkut?: boolean; orderedBy?: string; orderStatus?: ResourceOrderStatus; orderHandledBy?: string; resourceNeedMode?: boolean; resourceNeedCreatedBy?: string; resourceNeedSource?: ResourceNeed['source']; resourceNeedDisplayStatus?: string; resourceNeedHandler?: string; assignmentFailure?: string; overnightContinuation?: boolean }) {
  const cap  = `schema-col-${color}-cap`;
  const main = `schema-col-${color}-main`;
  return (
    <div className="schema-shift">
      <div className={`schema-timeline${overnightContinuation ? ' schema-timeline-overflow' : ''}`}>
        {shift.type === 'night' ? (
          overnightContinuation
            ? <><div className={`schema-tl-bar schema-tl-pos-night-span-cap ${cap}`} /><div className={`schema-tl-bar schema-tl-pos-night-span-main ${main}`} /></>
            : <><div className={`schema-tl-bar schema-tl-pos-night-end ${cap}`} /><div className={`schema-tl-bar schema-tl-pos-night-start ${main}`} /></>
        ) : (
          <>
            <div className={`schema-tl-bar schema-tl-pos-${shift.type}-cap  ${cap}`} />
            <div className={`schema-tl-bar schema-tl-pos-${shift.type}-main ${main}`} />
          </>
        )}
      </div>
      <div className="schema-shift-bottom">
        <span className="schema-shift-time">
          {shift.start}<span className="schema-shift-sep">–</span>{shift.end}
          {passInfo && <span className="schema-shift-info">{passInfo}</span>}
        </span>
        {isAkut && color === 'vacant' && (
          <span className="schema-akut-badge">Akut</span>
        )}
        {color === 'absence' && <span className="schema-absence-badge"><i className="fa-solid fa-user-clock" /> Frånvaro</span>}
        {color === 'vacant' && <span className="schema-vacancy-badge"><i className="fa-solid fa-user-plus" /> Resursbehov</span>}
        {resourceNeedMode && resourceNeedSource && <span className={`schema-resource-need-badge${resourceNeedHandler === 'Maja Andersson' ? ' schema-resource-need-badge-requester' : ''}`} title={`${resourceNeedLabel(resourceNeedSource)}${resourceNeedCreatedBy ? ` · Skapad av ${resourceNeedCreatedBy}` : ''} · ${resourceNeedDisplayStatus ?? 'Öppet'}${resourceNeedHandler ? ` · Hanteras av ${resourceNeedHandler}` : ''}`}><i className="fa-solid fa-user-clock" /> {resourceNeedLabel(resourceNeedSource)}{resourceNeedCreatedBy ? ` · ${resourceNeedCreatedBy}` : ''}</span>}
        {orderedBy && <span className="schema-order-badge" title={resourceNeedMode ? `Beställning · ${orderStatus ?? 'Beställd'} · Hanteras av ${orderHandledBy ?? orderedBy}` : `Beställd av ${orderedBy}`}><i className="fa-solid fa-cart-shopping" /><span className="schema-order-badge-text">{resourceNeedMode ? `${orderStatus ?? 'Beställd'} · ${orderHandledBy ?? orderedBy}` : `Beställd av ${orderedBy}`}</span></span>}
        {assignmentFailure && <span className="schema-assignment-failure-badge" title={assignmentFailure}><i className="fa-solid fa-robot" /><i className="fa-solid fa-triangle-exclamation" /> Kunde inte tillsättas</span>}
      </div>
    </div>
  );
}

function ShiftMonthCell({ shift, color, passInfo, isAkut, orderedBy, orderStatus, orderHandledBy, resourceNeedMode = false, resourceNeedCreatedBy, resourceNeedSource, resourceNeedDisplayStatus, resourceNeedHandler, assignmentFailure, overnightContinuation = false, noReplacement = false, isAbsent = false }: { shift: Shift; color: ColorScheme; passInfo?: string; isAkut?: boolean; orderedBy?: string; orderStatus?: ResourceOrderStatus; orderHandledBy?: string; resourceNeedMode?: boolean; resourceNeedCreatedBy?: string; resourceNeedSource?: ResourceNeed['source']; resourceNeedDisplayStatus?: string; resourceNeedHandler?: string; assignmentFailure?: string; overnightContinuation?: boolean; noReplacement?: boolean; isAbsent?: boolean }) {
  const cap  = `schema-col-${color}-cap`;
  const main = `schema-col-${color}-main`;
  const compactStatus: Record<string, string> = {
    'Under behandling': 'Påbörjat',
    'Förfrågan skickad': 'Frågad',
    'Besvarad': 'Svar',
    'Tillsatt': 'Bokad',
    'Borttaget': 'Borttaget',
  };
  const needStatusText = resourceNeedDisplayStatus ? compactStatus[resourceNeedDisplayStatus] ?? resourceNeedDisplayStatus : 'Öppet';
  const needHandlerTag = resourceNeedHandler?.split(/\s+/).map(part => part[0]).join('') ?? '';
  const needCreatorTag = resourceNeedCreatedBy?.split(/\s+/).map(part => part[0]).join('') ?? '';
  const orderStatusText = orderStatus ? compactStatus[orderStatus] ?? orderStatus : 'Beställd';
  const orderHandlerTag = orderHandledBy?.split(/\s+/).map(part => part[0]).join('') ?? '';
  return (
    <div className="schema-month-shift">
      <div className={`schema-timeline${overnightContinuation ? ' schema-timeline-overflow' : ''}`}>
        {shift.type === 'night' ? (
          overnightContinuation
            ? <><div className={`schema-tl-bar schema-tl-pos-night-span-cap ${cap}`} /><div className={`schema-tl-bar schema-tl-pos-night-span-main ${main}`} /></>
            : <><div className={`schema-tl-bar schema-tl-pos-night-end ${cap}`} /><div className={`schema-tl-bar schema-tl-pos-night-start ${main}`} /></>
        ) : (
          <>
            <div className={`schema-tl-bar schema-tl-pos-${shift.type}-cap  ${cap}`} />
            <div className={`schema-tl-bar schema-tl-pos-${shift.type}-main ${main}`} />
          </>
        )}
      </div>
      <div className="schema-shift-bottom">
        <span className="schema-month-shift-time">
          {shift.start}–{shift.end}
          {passInfo && <span className="schema-shift-info schema-shift-info-month">{passInfo}</span>}
        </span>
        {isAkut && color === 'vacant' && (
          <span className="schema-akut-badge schema-akut-badge-month">Akut</span>
        )}
        {noReplacement
          ? <span className="schema-absence-badge schema-absence-badge-month schema-no-replacement-badge" title="Frånvaron ska inte ersättas"><i className="fa-solid fa-user-slash" aria-hidden="true" /> Ersätt ej</span>
          : isAbsent && <span className="schema-absence-badge schema-absence-badge-month" title="Frånvaro"><i className="fa-solid fa-user-clock" /></span>}
        {color === 'vacant' && <span className="schema-vacancy-badge schema-vacancy-badge-month" title="Resursbehov"><i className="fa-solid fa-user-plus" /></span>}
        {resourceNeedMode && resourceNeedSource && <span className={`schema-resource-need-badge schema-resource-need-badge-month${resourceNeedHandler === 'Maja Andersson' ? ' schema-resource-need-badge-requester' : ''}`} title={`${resourceNeedLabel(resourceNeedSource)}${resourceNeedCreatedBy ? ` · Skapad av ${resourceNeedCreatedBy}` : ''} · ${resourceNeedDisplayStatus ?? 'Öppet'}${resourceNeedHandler ? ` · Hanteras av ${resourceNeedHandler}` : ''}`}><i className="fa-solid fa-user-clock" /><span>{resourceNeedSource === 'frånvaro' ? 'F' : resourceNeedSource === 'vakans' ? 'R' : 'E'}·{needCreatorTag || needStatusText}{needHandlerTag ? ` · ${needHandlerTag}` : ''}</span></span>}
        {orderedBy && <span className="schema-order-badge schema-order-badge-month" title={resourceNeedMode ? `Beställning · ${orderStatus ?? 'Beställd'} · Hanteras av ${orderHandledBy ?? orderedBy}` : `Beställd av ${orderedBy}`}><i className="fa-solid fa-cart-shopping" /><span className="schema-order-badge-text">{resourceNeedMode ? `${orderStatusText}${orderHandlerTag ? ` · ${orderHandlerTag}` : ''}` : `Beställd av ${orderedBy}`}</span></span>}
        {assignmentFailure && <span className="schema-assignment-failure-badge schema-assignment-failure-badge-month" title={assignmentFailure}><i className="fa-solid fa-robot" /><i className="fa-solid fa-triangle-exclamation" /></span>}
      </div>
    </div>
  );
}

function NightPassCarryIn({ color, compact = false }: { color: ColorScheme; compact?: boolean }) {
  return <span className={`schema-night-pass-carry${compact ? ' schema-night-pass-carry-compact' : ''}`} aria-hidden="true" title="Fortsättning av nattpass från föregående dag">
    <i className={`schema-night-pass-carry-cap schema-col-${color}-cap`} />
    <i className={`schema-night-pass-carry-main schema-col-${color}-main`} />
  </span>;
}

function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function availabilityInterval(availability: SubAvailability): AbsenceInterval {
  return {
    start: `${String(availability.startH).padStart(2, '0')}:${String(availability.startM).padStart(2, '0')}`,
    end: `${String(availability.endH).padStart(2, '0')}:${String(availability.endM).padStart(2, '0')}`,
  };
}

function carriesAvailabilityToNextDay(availability: SubAvailability | null): availability is SubAvailability {
  return Boolean(availability && timeToMinutes(availabilityInterval(availability).end) <= timeToMinutes(availabilityInterval(availability).start));
}

function isValidAbsenceInterval(shift: Shift, interval: AbsenceInterval): boolean {
  if (!interval.start || !interval.end || interval.start === interval.end) return false;
  const shiftStart = timeToMinutes(shift.start);
  const shiftEnd = timeToMinutes(shift.end) + (timeToMinutes(shift.end) <= shiftStart ? 1440 : 0);
  const rawStart = timeToMinutes(interval.start);
  const intervalStart = rawStart + (rawStart < shiftStart ? 1440 : 0);
  let intervalEnd = timeToMinutes(interval.end) + (timeToMinutes(interval.end) <= rawStart ? 1440 : 0);
  if (intervalEnd <= intervalStart) intervalEnd += 1440;
  return intervalStart >= shiftStart && intervalEnd <= shiftEnd;
}

function DayCellBand({ start, end, tone, portion = 'whole' }: {
  start: string;
  end: string;
  tone: 'absence' | 'available' | 'unavailable';
  portion?: 'start' | 'carry' | 'whole';
}) {
  const startMinute = timeToMinutes(start);
  const endMinute = timeToMinutes(end);
  const crossesMidnight = endMinute <= startMinute;
  const segments = crossesMidnight
    ? portion === 'start' ? [{ start: startMinute, end: 1440 }]
      : portion === 'carry' ? [{ start: 0, end: endMinute }]
        : [{ start: startMinute, end: 1440 }, { start: 0, end: endMinute }]
    : portion === 'carry' ? [] : [{ start: startMinute, end: endMinute }];
  return <>{segments.filter(segment => segment.end > segment.start).map((segment, index) => <span
    key={`${tone}-${index}`} aria-hidden="true"
    className={`schema-day-cell-band schema-day-cell-band-${tone}`}
    style={{ left: `${segment.start / 1440 * 100}%`, width: `${(segment.end - segment.start) / 1440 * 100}%` }}
  />)}</>;
}

function ActivityTimelineCell({ shift, activities, activityFills, availability, carryInAvailability, bookedAssignment, absenceLabel, absenceInterval, noReplacement = false, vacancyLabel, statusLabel, assignedSubstituteName, resourceNeedCreatedBy, resourceNeedSource, resourceNeedDisplayStatus, resourceNeedHandler, isOrdered = false, resourceStatus = false, isPast, hospitalMode = false, careMode = false, carryInShift, carryInActivities = [], carryInAbsenceLabel, carryInVacancyLabel, carryInIsOrdered = false, carryInAssignedSubstituteName, carryInIsPast = false, selectedActivityId, onCarryInDoubleClick, onPassDragStart, onPassDragOver, onPassDrop }: {
  shift: Shift | null;
  activities: ScheduleActivity[];
  activityFills: Record<string, ActivityFill>;
  availability: SubAvailability | null;
  carryInAvailability?: SubAvailability | null;
  bookedAssignment?: { start: string; end: string; name: string };
  absenceLabel?: string;
  absenceInterval?: AbsenceInterval;
  noReplacement?: boolean;
  vacancyLabel?: string;
  statusLabel?: string;
  assignedSubstituteName?: string;
  resourceNeedCreatedBy?: string;
  resourceNeedSource?: ResourceNeed['source'];
  resourceNeedDisplayStatus?: string;
  resourceNeedHandler?: string;
  isOrdered?: boolean;
  resourceStatus?: boolean;
  isPast: boolean;
  hospitalMode?: boolean;
  careMode?: boolean;
  carryInShift?: Shift | null;
  carryInActivities?: ScheduleActivity[];
  carryInAbsenceLabel?: string;
  carryInVacancyLabel?: string;
  carryInIsOrdered?: boolean;
  carryInAssignedSubstituteName?: string;
  carryInIsPast?: boolean;
  selectedActivityId?: string;
  onCarryInDoubleClick?: () => void;
  onPassDragStart?: (event: React.DragEvent, shift: Shift) => void;
  onPassDragOver: (event: React.DragEvent) => void;
  onPassDrop: (event: React.DragEvent, shift: Shift) => void;
}) {
  const segmentStyle = (start: string, end: string, continuesFromPrevious = false, continuesIntoNext = false): React.CSSProperties => {
    const left = timeToMinutes(start) / 1440 * 100;
    const width = Math.max(0, (timeToMinutes(end) - timeToMinutes(start)) / 1440 * 100);
    const overlap = Number(continuesFromPrevious) + Number(continuesIntoNext);
    return {
      left: continuesFromPrevious ? `calc(${left}% - 1px)` : `${left}%`,
      width: overlap ? `calc(${width}% + ${overlap}px)` : `${width}%`,
    };
  };
  const carryAvailabilityEnd = carryInAvailability ? availabilityInterval(carryInAvailability).end : '';
  const totalTime = shift ? `${shift.start}–${shift.end}`
    : bookedAssignment ? `${bookedAssignment.start}–${bookedAssignment.end}`
      : availability ? fmtAvailTime(availability)
        : carryInAvailability ? `00:00–${carryAvailabilityEnd} · fortsättning` : '';
  const statusCaption = statusLabel ?? absenceLabel ?? vacancyLabel;
  const showNoReplacement = Boolean(noReplacement && absenceLabel);
  const partialAbsence = careMode && Boolean(absenceLabel && shift && absenceInterval
    && (absenceInterval.start !== shift.start || absenceInterval.end !== shift.end));
  const rangeSegments = (start: string, end: string, portion: 'start' | 'carry' | 'whole' = 'whole') => {
    if (timeToMinutes(end) > timeToMinutes(start)) return [{ start, end }];
    if (portion === 'start') return [{ start, end: '24:00' }];
    if (portion === 'carry') return [{ start: '00:00', end }];
    return [{ start, end: '24:00' }, { start: '00:00', end }];
  };
  const activityTypes = careMode ? CARE_ACTIVITY_TYPES : hospitalMode ? HOSPITAL_ACTIVITY_TYPES : PRESCHOOL_ACTIVITY_TYPES;
  const activityBar = (activity: ScheduleActivity, portion: 'start' | 'carry', carry = false) => {
    const presentation = activityTypes[activity.kind];
    const assignment = activityFills[activity.id];
    const assignedName = assignment?.substituteName ?? (carry ? carryInAssignedSubstituteName ?? assignedSubstituteName : assignedSubstituteName);
    const segmentAbsenceLabel = carry ? carryInAbsenceLabel : absenceLabel;
    const preserveActivityColor = careMode && Boolean(segmentAbsenceLabel);
    const segmentVacancyLabel = carry ? carryInVacancyLabel : vacancyLabel;
    const segmentIsOrdered = carry ? carryInIsOrdered : isOrdered;
    const segments = rangeSegments(activity.start, activity.end, portion);
    const isFirstActivity = carry
      ? false
      : activities[0]?.id === activity.id;
    const isLastActivity = carry
      ? carryInActivities[carryInActivities.length - 1]?.id === activity.id
      : activities[activities.length - 1]?.id === activity.id
        && timeToMinutes(activity.end) > timeToMinutes(activity.start);
    return segments.map((segment, index) => <div
      key={`${activity.id}-${carry ? 'carry' : 'start'}-${index}`}
      role="img"
      className={`schema-activity-bar ${presentation.className}${activity.id === selectedActivityId ? ' schema-activity-bar-selected' : ''}${isFirstActivity && index === 0 ? ' schema-activity-bar-start-cap' : ''}${isLastActivity && index === segments.length - 1 ? ' schema-activity-bar-end-cap' : ''}${carry ? ' schema-activity-bar-carry' : timeToMinutes(activity.end) <= timeToMinutes(activity.start) ? ' schema-activity-bar-overflow-start' : ''}${!preserveActivityColor && !assignedName && segmentAbsenceLabel ? ' schema-activity-bar-absence' : !preserveActivityColor && !assignedName && segmentIsOrdered ? ' schema-activity-bar-ordered' : !preserveActivityColor && !assignedName && segmentVacancyLabel ? ' schema-activity-bar-vacant' : ''}${!preserveActivityColor && assignedName ? ' schema-activity-bar-filled' : ''}${carry && carryInIsPast && !isPast ? ' schema-activity-bar-past' : ''}`}
      data-activity-id={activity.id}
      style={segmentStyle(segment.start, segment.end, carry, segment.end === '24:00')}
      aria-label={`${activity.label}, ${activity.start} till ${activity.end}${assignedName ? `, vikarie ${assignedName}` : ''}${carry ? ', fortsättning från föregående dag' : ''}`}
      title={`${activity.label} · ${activity.start}–${activity.end}${assignedName ? ` · Tillsatt med ${assignedName}` : ''}${carry ? ' · Fortsättning av samma nattpass' : ''}`}
      data-activity-kind={activity.kind}
      data-activity-label={activity.label}
      data-activity-start={activity.start}
      data-activity-end={activity.end}
      data-activity-actionable={!carry ? 'true' : undefined}
      onDoubleClick={carry && onCarryInDoubleClick ? event => { event.stopPropagation(); onCarryInDoubleClick(); } : undefined}
    >
      {(carry || (timeToMinutes(segment.end) - timeToMinutes(segment.start)) / 1440 * 100 >= 12) && <span>{(careMode ? CARE_ACTIVITY_ABBREVIATIONS : hospitalMode ? HOSPITAL_ACTIVITY_ABBREVIATIONS : PRESCHOOL_ACTIVITY_ABBREVIATIONS)[activity.kind]}</span>}
      {assignedName && <i className="fa-solid fa-check schema-activity-assignment-check" aria-hidden="true" />}
    </div>);
  };
  const needTypeLabel = resourceNeedLabel(resourceNeedSource);
  const resourceStatusLabels: Record<string, string> = {
    'Under behandling': 'Påbörjad',
    'Förfrågan skickad': 'Förfrågan skickad',
    'Besvarad': 'Besvarad',
    'Tillsatt': 'Tillsatt',
    'Öppet': 'Öppet',
    'Borttaget': 'Borttaget',
  };
  const resourceStatusText = resourceNeedDisplayStatus
    ? resourceStatusLabels[resourceNeedDisplayStatus] ?? resourceNeedDisplayStatus
    : statusLabel ?? 'Öppet';
  const resourceStatusCaption = resourceStatusText === 'Tillsatt' && assignedSubstituteName
    ? `${resourceStatusText} ${assignedSubstituteName}`
    : resourceStatusText;
  return (
    <div
      className={`schema-activity-timeline${isPast ? ' schema-activity-timeline-past' : ''}${careMode && absenceLabel && !partialAbsence ? ' schema-activity-timeline-absence' : ''}`}
      aria-label={`Schema ${totalTime}`}
      draggable={Boolean(shift && onPassDragStart)}
      onDragStart={shift && onPassDragStart ? event => onPassDragStart(event, shift) : undefined}
      onDragOver={shift ? onPassDragOver : undefined}
      onDrop={shift ? event => onPassDrop(event, shift) : undefined}
    >
      <div className="schema-activity-lanes">
      {shift && rangeSegments(shift.start, shift.end, 'start').map((segment, index) => <div
        key={`pass-segment-${index}`}
        aria-hidden="true"
        className="schema-activity-pass-window"
        style={segmentStyle(segment.start, segment.end)}
        onDragOver={onPassDragOver}
        onDrop={event => onPassDrop(event, shift)}
      />)}
      <div className="schema-activity-row">
        {carryInActivities.map(activity => activityBar(activity, 'carry', true))}
        {activities.map(activity => activityBar(activity, 'start'))}
      </div>
      {bookedAssignment && !shift && <div className="schema-activity-row">
        <span
          className="schema-activity-booked-window"
          style={segmentStyle(bookedAssignment.start, bookedAssignment.end)}
          title={`Bokad som vikarie för ${bookedAssignment.name}, ${bookedAssignment.start}–${bookedAssignment.end}`}
        />
      </div>}
      {!shift && !bookedAssignment && <div className="schema-activity-row" aria-hidden="true" />}
      </div>
      <div className={`schema-activity-captions${hospitalMode ? ' schema-activity-captions-hospital' : ''}`}>
        {totalTime && <span className="schema-activity-time-line"><span className="schema-activity-total-time">{totalTime}</span>{resourceNeedSource && <span className="schema-activity-resource-need-caption" aria-hidden="true" title={`${needTypeLabel} resursbehov`}><i className="fa-solid fa-user-clock" /></span>}</span>}
        {carryInShift?.type === 'night' && <span className="schema-activity-carry-time">22:00–{carryInShift.end} · fortsättning</span>}
        {availability && shift && <span className="schema-activity-extra-availability-caption">Tillgänglig {fmtAvailTime(availability)}</span>}
        {carryInAvailability && (availability || shift) && <span className="schema-activity-extra-availability-caption">Tillgänglig 00:00–{carryAvailabilityEnd} · fortsättning</span>}
        {assignedSubstituteName && !resourceNeedSource && <span className="schema-activity-assignment-caption">Tillsatt med {assignedSubstituteName}</span>}
        {resourceNeedSource
          ? <span className={`schema-activity-resource-status-caption${resourceStatusText === 'Tillsatt' ? ' schema-activity-resource-status-filled' : ''}`} title={`${resourceStatusCaption}${resourceNeedHandler ? ` · Hanteras av ${resourceNeedHandler}` : ''}`}>{resourceStatusCaption}</span>
          : showNoReplacement
            ? <><span className="schema-activity-absence-caption">{absenceLabel}</span>
                <span className="schema-activity-no-replacement-badge" title="Frånvaron ska inte ersättas"><i className="fa-solid fa-user-slash" aria-hidden="true" />Ersätt ej</span></>
          : statusCaption && <span className={`schema-activity-absence-caption${vacancyLabel ? ' schema-activity-vacancy-caption' : ''}${resourceStatus ? ' schema-activity-resource-status-caption' : ''}`}>{statusCaption}</span>}
      </div>
    </div>
  );
}

// ─── Substitute panel ─────────────────────────────────────────────────────────

interface SubstitutePanelProps {
  isOpen: boolean;
  browseAll: boolean;
  state: SubPanelState | null;
  candidates: SubstituteCandidate[];
  unreadMessageEntities: Set<string>;
  singleAssignment?: boolean;
  preschoolMode?: boolean;
  careMode?: boolean;
  targetUnitId?: string;
  targetCompetencies?: string[];
  bookingsByCandidate?: Record<string, SubBookedShift[]>;
  highlightedCandidateId?: string | null;
  highlightedCandidateBooking?: { candidateId: string; dateStr: string } | null;
  relatedCandidateIds?: string[];
  relatedCandidateBookingKeys?: string[];
  onSelectCandidate?: (candidateId: string) => void;
  onSelectCandidateBooking?: (candidateId: string, booking: SubBookedShift) => void;
  columns: ViewColumn[];
  viewType: ViewType;
  viewColumnWidth?: number;
  onClose: () => void;
  onSendRequest: (selectedIds: string[]) => void;
  onDirectAssign: (selectedIds: string[]) => void;
  onOpenDetails: (substituteId: string, dateStr: string, directAssignmentAllowed?: boolean) => void;
  onSetAvailability: (substituteId: string, dateStr: string, availability: SubAvailability | null) => void;
  onRestoreAvailability: (substituteId: string, dateStr: string) => void;
  onReportSick: (substituteId: string, dateStr: string) => void;
  onClearSickness: (substituteId: string, dateStr: string) => void;
  availabilityOverrides: SubstituteAvailabilityOverrides;
  absences: SubstituteAbsences;
  onDragStart: (e: React.DragEvent, subId: string) => void;
  onDragStartAvailability: (event: React.DragEvent, candidateId: string, dateStr: string) => void;
  scrollRef: React.RefObject<HTMLDivElement>;
  tableWidth: number;
  tableInset: number;
  panelLeft?: number;
  panelWidth?: number;
}

function SubstitutePanel({
  isOpen, browseAll, state, candidates, unreadMessageEntities, singleAssignment = false, preschoolMode = false, careMode = false, targetUnitId, targetCompetencies = [], bookingsByCandidate = SUB_BOOKED_SHIFTS, columns, viewType, viewColumnWidth: viewColumnWidthOverride,
  highlightedCandidateId = null, highlightedCandidateBooking = null, relatedCandidateIds = [], relatedCandidateBookingKeys = [], onSelectCandidate, onSelectCandidateBooking,
  onClose, onSendRequest, onDirectAssign, onOpenDetails, onSetAvailability, onRestoreAvailability, onReportSick, onClearSickness,
  availabilityOverrides, absences,
  onDragStart, onDragStartAvailability, scrollRef, tableWidth, tableInset, panelLeft, panelWidth,
}: SubstitutePanelProps) {
  const [filterRoles, setFilterRoles] = useState<string[]>([]);
  const [filterText, setFilterText] = useState('');
  const [matchDetailId, setMatchDetailId] = useState<string | null>(null);
  const [filterCategories, setFilterCategories] = useState<string[]>([]);
  const [categoryFilterOpen, setCategoryFilterOpen] = useState(false);
  const categoryFilterTriggerRef = useRef<HTMLButtonElement>(null);
  const categoryFilterPopupRef = useRef<HTMLDivElement>(null);
  const [categoryFilterBounds, setCategoryFilterBounds] = useState<{ top: number; left: number; width: number } | null>(null);
  const [filterCompetencies, setFilterCompetencies] = useState<string[]>([]);
  const [filterPass,  setFilterPass]  = useState('alla');
  const [timeFlexibility, setTimeFlexibility] = useState(1);
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const [continuityFilter, setContinuityFilter] = useState(false);
  const [clearanceFilter, setClearanceFilter] = useState(false);
  const [onboardedFilter, setOnboardedFilter] = useState(false);
  const [costFocusFilter, setCostFocusFilter] = useState(false);
  const [expandedSubId, setExpandedSubId] = useState<string | null>(null);
  const [selectedSubIds, setSelectedSubIds] = useState<string[]>([]);
  const [contextTarget, setContextTarget] = useState<SubstituteContextTarget | null>(null);
  const [contextActions, setContextActions] = useState<SubstituteContextAction[]>([]);
  const [contextMenuPosition, setContextMenuPosition] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!contextMenuPosition) return;
    const closeMenu = () => setContextMenuPosition(null);
    document.addEventListener('mousedown', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    return () => {
      document.removeEventListener('mousedown', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
    };
  }, [contextMenuPosition]);

  useEffect(() => {
    setFilterRoles([]);
    setFilterText('');
    setMatchDetailId(null);
    setFilterCategories([]);
    setCategoryFilterOpen(false);
    setFilterCompetencies([]);
    setFilterPass('alla');
    setTimeFlexibility(1);
    setAdvancedFiltersOpen(false);
    setContinuityFilter(false);
    setClearanceFilter(false);
    setOnboardedFilter(false);
    setCostFocusFilter(false);
    if (preschoolMode && !state?.matchCandidates && targetCompetencies.length > 0) setFilterCompetencies(targetCompetencies);
    setSelectedSubIds([]);
    setExpandedSubId(null);
  }, [browseAll, preschoolMode, state?.dateStr, state?.personId, state?.targetActivityId, state?.targetType, state?.matchCandidates, targetCompetencies]);

  useEffect(() => {
    if (!categoryFilterOpen) return;
    const updatePopupPosition = () => {
      const rect = categoryFilterTriggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.max(rect.width, 190);
      setCategoryFilterBounds({
        top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 120)),
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        width,
      });
    };
    updatePopupPosition();
    const closeOnOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!categoryFilterTriggerRef.current?.contains(target) && !categoryFilterPopupRef.current?.contains(target)) setCategoryFilterOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    window.addEventListener('resize', updatePopupPosition);
    window.addEventListener('scroll', updatePopupPosition, true);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      window.removeEventListener('resize', updatePopupPosition);
      window.removeEventListener('scroll', updatePopupPosition, true);
    };
  }, [categoryFilterOpen]);

  const toggleCategoryFilter = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (categoryFilterOpen) {
      setCategoryFilterOpen(false);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.max(rect.width, 190);
    setCategoryFilterBounds({
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 120)),
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      width,
    });
    setCategoryFilterOpen(true);
  };

  const toggleExpand = useCallback((id: string) => {
    setExpandedSubId(prev => prev === id ? null : id);
  }, []);

  const browseShift: Shift | null = useMemo(() => {
    if (filterPass === 'alla') return browseAll ? null : state?.shift ?? null;
    const t = PASS_TO_SHIFT[filterPass];
    return { type: t, ...SHIFT_DEFS[t] };
  }, [browseAll, filterPass, state?.shift]);
  const candidateRoles = useMemo(() => [...new Set(candidates.map(candidate => candidate.role))]
    .sort((a, b) => a.localeCompare(b, 'sv'))
    .map(role => ({ id: role, label: role })), [candidates]);
  const candidateCategories = useMemo(() => {
    const categories = [...new Set(candidates.map(candidate => candidate.category))]
      .map(category => ({ id: category, label: category }));
    if (preschoolMode && candidates.some(candidate => candidate.ownUnitIds?.length)) {
      categories.push({ id: OWN_UNIT_CATEGORY_FILTER_ID, label: 'Egna vikarier' });
    }
    return categories.sort((a, b) => a.label.localeCompare(b.label, 'sv'));
  }, [candidates, preschoolMode]);
  const candidateCompetencies = useMemo(() => [...new Set(candidates.flatMap(candidate => candidate.competencies ?? SUB_DETAILS[candidate.id]?.competencies ?? []))]
    .sort((a, b) => a.localeCompare(b, 'sv'))
    .map(competency => ({ id: competency, label: competency })), [candidates]);

  const matchMode = Boolean(preschoolMode && !browseAll && state?.matchCandidates);
  const candidateMatches = useMemo<Record<string, CandidateMatch>>(() => {
    if (!matchMode || !state) return {};
    const date = parseDate(state.dateStr);
    const previousDateStr = toDateStr(addDays(date, -1));
    return Object.fromEntries(candidates.map(candidate => {
      const availability = getSubAvailability(candidate.id, date, availabilityOverrides, absences);
      const availabilityPercent = availability ? subAvailPct(availability, state.shift) : 0;
      const skills = candidate.competencies ?? SUB_DETAILS[candidate.id]?.competencies ?? [];
      const matchedSkills = targetCompetencies.filter(skill => skills.includes(skill));
      const roleMatches = !state.targetRole || candidate.role === state.targetRole;
      const sameUnit = !targetUnitId || Boolean(candidate.ownUnitIds?.includes(targetUnitId));
      const flags = getCandidateScreeningFlags(candidate.id);
      const bookings = bookingsByCandidate[candidate.id] ?? [];
      const booked = bookings.some(booking => booking.dateStr === state.dateStr || booking.dateStr === previousDateStr && timeMinutes(booking.end) <= timeMinutes(booking.start));
      const restConflict = candidateHasRestConflict(candidate.id, date, state.shift, bookings, availabilityOverrides);
      const criteria: CandidateMatchCriterion[] = [
        { label: 'Roll', achieved: roleMatches ? 30 : 0, possible: 30, detail: state.targetRole ? `${candidate.role} · sökt: ${state.targetRole}` : 'Ingen särskild roll krävs' },
        { label: 'Tillgänglig tid', achieved: Math.round(availabilityPercent * .35), possible: 35, detail: availability ? `${fmtAvailTime(availability)} · täcker ${availabilityPercent} % av passet` : 'Ingen tillgänglig tid registrerad' },
        { label: 'Kompetenser', achieved: targetCompetencies.length ? Math.round(matchedSkills.length / targetCompetencies.length * 20) : 20, possible: 20, detail: targetCompetencies.length ? `${matchedSkills.length} av ${targetCompetencies.length}: ${matchedSkills.join(', ') || 'inga'}` : 'Inga särskilda kompetenser krävs' },
        { label: 'Samma enhet', achieved: sameUnit ? 10 : 0, possible: 10, detail: !targetUnitId ? 'Ingen enhet angiven' : sameUnit ? 'Kopplad till enheten' : 'Annan eller okänd enhet' },
        { label: 'Inskolning och utdrag', achieved: flags.onboarded && flags.clearance ? 5 : 0, possible: 5, detail: flags.onboarded && flags.clearance ? 'Båda uppfyllda' : 'Minst ett underlag saknas' },
      ];
      const blocker = !roleMatches ? 'Fel roll' : booked ? 'Redan bokad på pass' : restConflict ? 'Krock med dygnsvila' : undefined;
      const rawScore = criteria.reduce((sum, criterion) => sum + criterion.achieved, 0);
      const percent = blocker ? Math.min(rawScore, 39) : rawScore;
      return [candidate.id, { percent, tone: percent >= 75 ? 'green' : percent >= 50 ? 'yellow' : 'red', criteria, blocker } satisfies CandidateMatch];
    }));
  }, [absences, availabilityOverrides, bookingsByCandidate, candidates, matchMode, state, targetCompetencies, targetUnitId]);

  const availSubs = useMemo(() => {
    const matchesFilters = (sub: SubstituteCandidate) => {
      if (filterText.trim()) {
        const query = filterText.trim().toLocaleLowerCase('sv');
        const searchable = [sub.name, sub.role, sub.category, sub.costLevel, ...(sub.competencies ?? SUB_DETAILS[sub.id]?.competencies ?? [])].join(' ').toLocaleLowerCase('sv');
        if (!searchable.includes(query)) return false;
      }
      if (filterRoles.length > 0 && !filterRoles.includes(sub.role)) return false;
      if (filterCategories.length > 0) {
        const selectedOwnUnitCategory = preschoolMode && filterCategories.includes(OWN_UNIT_CATEGORY_FILTER_ID);
        const matchesOwnUnit = selectedOwnUnitCategory
          && Boolean(sub.ownUnitIds?.length)
          && (!targetUnitId || sub.ownUnitIds?.includes(targetUnitId));
        if (!filterCategories.includes(sub.category) && !matchesOwnUnit) return false;
      }
      if (filterCompetencies.length > 0) {
        const competencies = sub.competencies ?? SUB_DETAILS[sub.id]?.competencies ?? [];
        if (!filterCompetencies.some(competency => competencies.includes(competency))) return false;
      }
      if (preschoolMode) {
        const flags = getCandidateScreeningFlags(sub.id);
        if (continuityFilter && !flags.continuity) return false;
        if (clearanceFilter && !flags.clearance) return false;
        if (onboardedFilter && !flags.onboarded) return false;
      }
      if (preschoolMode && costFocusFilter && !['Gratis', 'Kostnadsnivå 1'].includes(sub.costLevel)) return false;
      return true;
    };
    const conflictsWithBlockedTime = (sub: SubstituteCandidate, date: Date, shift: Shift) =>
      candidateHasRestConflict(sub.id, date, shift, bookingsByCandidate[sub.id] ?? [], availabilityOverrides);
    let list: SubstituteCandidate[];
    if (matchMode) {
      list = candidates.filter(matchesFilters).sort((a, b) =>
        (candidateMatches[b.id]?.percent ?? 0) - (candidateMatches[a.id]?.percent ?? 0) || a.name.localeCompare(b.name, 'sv'));
    } else if (browseAll) {
      list = candidates.filter(sub => {
        if (!matchesFilters(sub)) return false;
        if (singleAssignment && sub.category === 'Tillgänglig medarbetare' && !browseShift) {
          const hasSelfAvailability = columns.some(column => {
            const dateStr = toDateStr(column.date);
            if ((bookingsByCandidate[sub.id] ?? []).some(booking => booking.dateStr === dateStr)) return false;
            return Boolean(getSubAvailability(sub.id, column.date, availabilityOverrides, absences));
          });
          if (!hasSelfAvailability) return false;
        }
        if (browseShift) {
          const hasMatchingAvailability = columns.some(column => {
            const dateStr = toDateStr(column.date);
            if ((bookingsByCandidate[sub.id] ?? []).some(booking => booking.dateStr === dateStr)) return false;
            const avail = getSubAvailability(sub.id, column.date, availabilityOverrides, absences);
            return Boolean(avail
              && !conflictsWithBlockedTime(sub, column.date, browseShift)
              && getAvailableSubs(browseShift, column.date, timeFlexibility, availabilityOverrides, absences, candidates).some(candidate => candidate.id === sub.id));
          });
          if (!hasMatchingAvailability) return false;
        }
        return true;
      });
      const rankingShift = browseShift ?? (preschoolMode ? { type: 'day' as const, ...SHIFT_DEFS.day } : null);
      if (rankingShift) {
        list = [...list].sort((a, b) => {
          const bestScore = (candidate: SubstituteCandidate) => Math.max(...columns.map(column =>
            candidateRankScore(candidate, column.date, rankingShift, availabilityOverrides, absences)
          ));
          return bestScore(b) - bestScore(a) || a.name.localeCompare(b.name, 'sv');
        });
      } else {
        list = [...list].sort((a, b) => a.name.localeCompare(b.name, 'sv'));
      }
    } else {
      list = state && browseShift
        ? getAvailableSubs(browseShift, parseDate(state.dateStr), state.targetType === 'activity' && !preschoolMode ? 0 : timeFlexibility, availabilityOverrides, absences, candidates)
          .filter(candidate => matchesFilters(candidate) && !conflictsWithBlockedTime(candidate, parseDate(state.dateStr), browseShift))
        : [];
      if (state && browseShift) {
        const date = parseDate(state.dateStr);
        list = [...list].sort((a, b) =>
          candidateRankScore(b, date, browseShift, availabilityOverrides, absences)
          - candidateRankScore(a, date, browseShift, availabilityOverrides, absences)
        );
      }
    }
    return list;
  }, [absences, availabilityOverrides, bookingsByCandidate, browseAll, candidates, candidateMatches, matchMode, filterText, filterRoles, filterCategories, filterCompetencies, browseShift, columns, singleAssignment, state, timeFlexibility, preschoolMode, continuityFilter, clearanceFilter, onboardedFilter, costFocusFilter]);

  const panelClass = `schema-sub-panel${isOpen ? ' schema-sub-panel-open' : ''}${singleAssignment ? ' schema-sub-panel-single-assignment' : ''}${preschoolMode ? ' schema-sub-panel-preschool' : ''}${careMode ? ' schema-sub-panel-care' : ''}`;
  const fillLabel = preschoolMode ? 'Kandidater' : 'Vikarier';
  const viewColumnWidth = viewColumnWidthOverride ?? VIEW_COLUMN_WIDTH[viewType];
  const tableMinWidth = EMPLOYEE_COLUMN_WIDTH + viewColumnWidth * columns.length;

  useEffect(() => {
    const visibleIds = new Set(availSubs.map(substitute => substitute.id));
    setSelectedSubIds(current => current.filter(id => visibleIds.has(id)));
  }, [availSubs]);

  const defaultContextDate = state?.dateStr
    ?? toDateStr(columns.find(column => toDateStr(column.date) >= TODAY_STR)?.date ?? columns[0]?.date ?? new Date(TODAY_STR));

  const openPersonContext = useCallback((event: React.MouseEvent, substituteId: string) => {
    event.preventDefault();
    event.stopPropagation();
    onSelectCandidate?.(substituteId);
    const dateStr = defaultContextDate;
    const key = substituteAvailabilityKey(substituteId, dateStr);
    setContextTarget({ substituteId, dateStr });
    setContextActions([
      { id: 'show-details', text: preschoolMode ? 'Visa kandidatdetaljer' : 'Visa vikarieuppgifter', icon: 'id-card' },
      { id: 'edit-availability', text: 'Ändra tillgänglighet', icon: 'clock', beginGroup: true },
      absences[key]
        ? { id: 'clear-sickness', text: 'Ta bort sjukanmälan', icon: 'calendar-check' }
        : { id: 'report-sick', text: 'Sjukanmäl', icon: 'calendar-xmark' },
      ...(preschoolMode && state ? [{ id: 'assign-direct' as const, text: 'Tillsätt direkt', icon: 'user-check', beginGroup: true }] : []),
      { id: 'send-request', text: 'Skicka förfrågan', icon: 'paper-plane', beginGroup: true },
    ]);
    setContextMenuPosition({ x: event.clientX, y: event.clientY });
  }, [absences, defaultContextDate, onSelectCandidate, preschoolMode, state]);

  const openAvailabilityContext = useCallback((event: React.MouseEvent, substituteId: string, dateStr: string, isPast: boolean, isBooked: boolean) => {
    event.preventDefault();
    event.stopPropagation();
    const candidateBookings = bookingsByCandidate[substituteId] ?? [];
    const clickedBooking = candidateBookings.find(booking => booking.dateStr === dateStr)
      ?? candidateBookings.find(booking => booking.dateStr === toDateStr(addDays(parseDate(dateStr), -1)) && timeMinutes(booking.end) <= timeMinutes(booking.start));
    if (clickedBooking && isBooked) onSelectCandidateBooking?.(substituteId, clickedBooking);
    else onSelectCandidate?.(substituteId);
    const key = substituteAvailabilityKey(substituteId, dateStr);
    const hasOverride = Object.prototype.hasOwnProperty.call(availabilityOverrides, key);
    const isAbsent = Boolean(absences[key]);
    const actions: SubstituteContextAction[] = [
      { id: 'show-details', text: 'Visa vikarieuppgifter', icon: 'id-card' },
    ];
    if (!isPast) {
      if (!isBooked && !isAbsent) {
        actions.push({ id: 'edit-availability', text: 'Ändra tillgänglighet', icon: 'clock', beginGroup: true });
        actions.push({ id: 'mark-unavailable', text: 'Markera ej tillgänglig', icon: 'ban' });
        if (hasOverride) actions.push({ id: 'restore-availability', text: 'Återställ till grundtillgänglighet', icon: 'rotate-left' });
      }
      actions.push(isAbsent
        ? { id: 'clear-sickness', text: 'Ta bort sjukanmälan', icon: 'calendar-check', beginGroup: true }
        : { id: 'report-sick', text: 'Sjukanmäl', icon: 'calendar-xmark', beginGroup: true });
    }
    setContextTarget({ substituteId, dateStr });
    setContextActions(actions);
    setContextMenuPosition({ x: event.clientX, y: event.clientY });
  }, [absences, availabilityOverrides, bookingsByCandidate, onSelectCandidate, onSelectCandidateBooking]);

  const handleContextAction = useCallback((event: { itemData?: SubstituteContextAction }) => {
    if (!contextTarget || !event.itemData) return;
    setContextMenuPosition(null);
    const { substituteId, dateStr } = contextTarget;
    if (candidateMatches[substituteId]?.tone === 'red' && (event.itemData.id === 'send-request' || event.itemData.id === 'assign-direct')) return;
    switch (event.itemData.id) {
      case 'show-details':
      case 'edit-availability': onOpenDetails(substituteId, dateStr, candidateMatches[substituteId]?.tone !== 'red'); break;
      case 'mark-unavailable': onSetAvailability(substituteId, dateStr, null); break;
      case 'restore-availability': onRestoreAvailability(substituteId, dateStr); break;
      case 'report-sick': onReportSick(substituteId, dateStr); break;
      case 'clear-sickness': onClearSickness(substituteId, dateStr); break;
      case 'send-request': onSendRequest([substituteId]); break;
      case 'assign-direct': onDirectAssign([substituteId]); break;
    }
  }, [candidateMatches, contextTarget, onClearSickness, onDirectAssign, onOpenDetails, onReportSick, onRestoreAvailability, onSendRequest, onSetAvailability]);

  return (
    <div className={panelClass} role="region" aria-label={fillLabel} data-feedback-anchor="candidate-panel" style={preschoolMode && panelLeft !== undefined && panelWidth !== undefined ? { left: panelLeft, width: panelWidth, right: 'auto' } : undefined}>
      {/* Header */}
      <div className="schema-sub-panel-header">
        <i className="fa-solid fa-users" />
        <span className="schema-sub-panel-title">{fillLabel}</span>
        {!browseAll && state && (
          <span className="schema-sub-panel-context">
            {state.targetPersonName}
            <span className="schema-sub-panel-context-sep"> · </span>
            {state.targetActivityLabel && <>{state.targetActivityLabel}<span className="schema-sub-panel-context-sep"> · </span></>}
            {state.dateStr}
            <span className="schema-sub-panel-context-sep"> · </span>
            {state.shift.start}–{state.shift.end}
          </span>
        )}
        <div className="schema-sub-panel-spacer" />
        <button className="schema-sub-panel-close" onClick={onClose} title="Stäng">
          <i className="fa-solid fa-xmark" />
        </button>
      </div>

      {/* Actions and filters */}
      <div className={`schema-sub-send-bar${preschoolMode ? ' schema-sub-send-bar-preschool' : ''}`}>
        {preschoolMode ? <>
          <div className="schema-sub-action-buttons">
            <button
              className="btn-primary schema-sub-send-btn"
              disabled={selectedSubIds.length === 0}
              onClick={() => onSendRequest(selectedSubIds)}
            >
              <i className="fa-solid fa-paper-plane" /> Skicka förfrågan
            </button>
            <button
              className="btn-secondary schema-sub-send-btn schema-sub-direct-btn"
              disabled={selectedSubIds.length !== 1 || !state}
              title={!state ? 'Öppna kandidater från ett pass eller resursbehov för att välja mål' : undefined}
              onClick={() => onDirectAssign(selectedSubIds)}
            >
              <i className="fa-solid fa-user-check" /> Tillsätt direkt
            </button>
          </div>
          <div className="schema-sub-filter-fields schema-sub-filter-fields-preschool">
            <div className={`schema-sub-category-filter${categoryFilterOpen ? ' schema-sub-category-filter-open' : ''}`}>
              <button ref={categoryFilterTriggerRef} type="button" className="schema-sub-category-filter-button" aria-label="Välj kandidatkategorier" aria-expanded={categoryFilterOpen} onClick={toggleCategoryFilter}>
                <span>{filterCategories.length === 0 ? 'Alla kategorier' : `${filterCategories.length} kategorier`}</span>
                <i className={`fa-solid fa-chevron-${categoryFilterOpen ? 'up' : 'down'}`} aria-hidden="true" />
              </button>
            </div>
            <label className="schema-sub-flexibility-filter">
              <span className="sr-only">Tidsflexibilitet</span>
              <select aria-label="Tidsflexibilitet" value={timeFlexibility} onChange={event => setTimeFlexibility(Number(event.currentTarget.value))}>
                {[1, 2, 3, 4].map(hours => <option key={hours} value={hours}>± {hours} tim</option>)}
              </select>
            </label>
            <TagBox
              dataSource={candidateCompetencies}
              displayExpr="label"
              valueExpr="id"
              value={filterCompetencies}
              onValueChanged={event => setFilterCompetencies(current => preserveStringArrayWhenUnchanged(current, normalizeFilterValues(event.value)))}
              placeholder="Kompetens"
              showSelectionControls={true}
              showClearButton={true}
              applyValueMode="instantly"
              multiline={false}
              stylingMode="outlined"
              width={190}
            />
            <label className="schema-sub-advanced-checkbox schema-sub-cost-focus schema-sub-stage-one-checkbox"><input type="checkbox" checked={costFocusFilter} onChange={event => setCostFocusFilter(event.currentTarget.checked)} /><span>Kostnadsfokus</span></label>
            <label className="schema-sub-advanced-checkbox schema-sub-stage-one-checkbox" title="Har arbetat på samma enhet det senaste halvåret"><input type="checkbox" checked={continuityFilter} onChange={event => setContinuityFilter(event.currentTarget.checked)} /><span>Kontinuitet</span></label>
            <button type="button" className={`btn-secondary schema-sub-advanced-toggle${advancedFiltersOpen ? ' active' : ''}`} aria-expanded={advancedFiltersOpen} onClick={() => setAdvancedFiltersOpen(open => !open)}>
              <i className={`fa-solid fa-chevron-${advancedFiltersOpen ? 'up' : 'down'}`} /> Fler filter
            </button>
          </div>
          {advancedFiltersOpen && <div className="schema-sub-advanced-filters">
            <label className="schema-sub-text-filter">Textfilter
              <input type="search" placeholder="Sök kandidat, roll eller kompetens" value={filterText} onChange={event => setFilterText(event.currentTarget.value)} />
            </label>
            <div className="schema-sub-role-filter"><span>Roll</span><TagBox
              dataSource={candidateRoles} displayExpr="label" valueExpr="id" value={filterRoles}
              onValueChanged={event => setFilterRoles(current => preserveStringArrayWhenUnchanged(current, normalizeFilterValues(event.value)))}
              placeholder="Alla roller" showSelectionControls={true} showClearButton={true}
              applyValueMode="instantly" multiline={false} stylingMode="outlined" width={190}
            /></div>
            <label className="schema-sub-advanced-checkbox"><input type="checkbox" checked={clearanceFilter} onChange={event => setClearanceFilter(event.currentTarget.checked)} /><span>Belastningsregisterutdrag finns</span></label>
            <label className="schema-sub-advanced-checkbox"><input type="checkbox" checked={onboardedFilter} onChange={event => setOnboardedFilter(event.currentTarget.checked)} /><span>Inskolad</span></label>
            <button type="button" className="btn-secondary schema-sub-filter-reset" onClick={() => {
              setFilterText(''); setFilterRoles([]); setFilterCategories([]); setFilterCompetencies(matchMode ? [] : targetCompetencies); setTimeFlexibility(1);
              setContinuityFilter(false); setClearanceFilter(false); setOnboardedFilter(false); setCostFocusFilter(false);
            }}><i className="fa-solid fa-rotate-left" /> Rensa filter</button>
          </div>}
        </> : <>
        <button
          className="btn-primary schema-sub-send-btn"
          disabled={selectedSubIds.length === 0 || (singleAssignment && !state)}
          onClick={() => onSendRequest(selectedSubIds)}
        >
          <i className="fa-solid fa-paper-plane" />
          {singleAssignment ? state ? 'Välj vikarie' : 'Dra vikarie till pass' : 'Skicka förfrågan'}
        </button>
        <div className="schema-sub-filter-fields">
          <TagBox
            dataSource={candidateRoles}
            displayExpr="label"
            valueExpr="id"
            value={filterRoles}
            onValueChanged={e => setFilterRoles(current => preserveStringArrayWhenUnchanged(current, normalizeFilterValues(e.value)))}
            placeholder="Alla roller..."
            showSelectionControls={true}
            showClearButton={true}
            applyValueMode="instantly"
            multiline={false}
            stylingMode="outlined"
            width={210}
          />
          <div className={`schema-sub-category-filter${categoryFilterOpen ? ' schema-sub-category-filter-open' : ''}`}>
            <label>Vikariekategori</label>
            <button ref={categoryFilterTriggerRef} type="button" className="schema-sub-category-filter-button" aria-label="Välj vikariekategorier" aria-expanded={categoryFilterOpen} onClick={toggleCategoryFilter}>
              <span>{filterCategories.length === 0 ? 'Alla kategorier' : `${filterCategories.length} valda`}</span>
              <i className={`fa-solid fa-chevron-${categoryFilterOpen ? 'up' : 'down'}`} aria-hidden="true" />
            </button>
            {filterCategories.length > 0 && <span className="schema-sub-category-filter-count">Visar {availSubs.length} vikarier</span>}
          </div>
          <SelectBox
            dataSource={PASS_TYPES}
            displayExpr="label"
            valueExpr="id"
            value={filterPass}
            onValueChanged={e => setFilterPass(e.value ?? 'alla')}
            showClearButton={false}
            width={145}
            stylingMode="outlined"
          />
          <TagBox
            dataSource={candidateCompetencies}
            displayExpr="label"
            valueExpr="id"
            value={filterCompetencies}
            onValueChanged={e => setFilterCompetencies(current => preserveStringArrayWhenUnchanged(current, normalizeFilterValues(e.value)))}
            placeholder="Alla kompetenser..."
            showSelectionControls={true}
            showClearButton={true}
            applyValueMode="instantly"
            multiline={false}
            stylingMode="outlined"
            width={230}
          />
          {!browseAll && state && state.targetType !== 'activity' && (
            <SelectBox
              dataSource={TIME_FLEXIBILITY}
              displayExpr="label"
              valueExpr="id"
              value={timeFlexibility}
              onValueChanged={e => setTimeFlexibility(Number(e.value ?? 1))}
              width={205}
              stylingMode="outlined"
            />
          )}
          {(filterRoles.length > 0 || filterCategories.length > 0 || filterCompetencies.length > 0 || filterPass !== 'alla' || timeFlexibility !== 1) && (
            <button type="button" className="btn-secondary schema-sub-filter-reset" onClick={() => {
              setFilterRoles([]);
              setFilterCategories([]);
              setFilterCompetencies([]);
              setFilterPass('alla');
              setTimeFlexibility(1);
            }}><i className="fa-solid fa-rotate-left" /> Rensa filter</button>
          )}
        </div>
        <span className="schema-sub-send-hint">{preschoolMode ? 'Markera en eller flera kandidater i listan' : singleAssignment ? state ? 'Välj en vikarie för det markerade passet eller aktiviteten' : 'Dra en vikarie till ett pass i schemat' : 'Markera vikarier i listan nedan'}</span>
        {preschoolMode && <div className="schema-sub-availability-legend" aria-label="Förklaring av tidsmarkeringar">
          {careMode && <span><i className="schema-sub-availability-legend-unspecified" aria-hidden="true" /> Ingen tid angiven</span>}
          <span><i className="schema-sub-availability-legend-available" aria-hidden="true" /> Tillgänglig</span>
          <span><i className="schema-sub-availability-legend-unavailable" aria-hidden="true" /> Ej tillgänglig</span>
          <span><i className="schema-sub-availability-legend-rest" aria-hidden="true" /> Dygnsvila</span>
          {careMode && <span><i className="schema-sub-availability-legend-booked" aria-hidden="true" /> Bokad</span>}
        </div>}
        </>}
      </div>

      {/* Scrollable table — synced with main schedule */}
      <div ref={scrollRef} className="schema-sub-panel-body" style={tableInset ? { paddingLeft: tableInset } : undefined}>
        <table
          className="schema-table schema-sub-table"
          style={{ width: tableWidth || '100%', minWidth: tableMinWidth }}
        >
          <colgroup>
            <col style={{ width: EMPLOYEE_COLUMN_WIDTH }} />
            {columns.map((_, index) => <col key={index} style={{ width: viewColumnWidth }} />)}
          </colgroup>
          <thead>
            <tr>
              <th className="schema-employee-header schema-sub-sticky-col schema-sub-th-select">
                {!singleAssignment && (() => {
                  return (
                    <input
                      type="checkbox"
                      className="schema-sub-all-checkbox"
                      aria-label="Markera alla vikarier"
                      checked={availSubs.length > 0 && availSubs.every(substitute => selectedSubIds.includes(substitute.id))}
                      onChange={e => {
                        const checked = e.currentTarget.checked;
                        setSelectedSubIds(checked ? availSubs.map(substitute => substitute.id) : []);
                      }}
                    />
                  );
                })()}
                <span>
                  {preschoolMode ? 'Kandidat' : 'Vikarie'}
                  {availSubs.length > 0 && (
                    <span className="schema-sub-count"> ({availSubs.length})</span>
                  )}
                </span>
              </th>
              {columns.map((col, i) => {
                const ds = toDateStr(col.date);
                const isTarget = !browseAll && state && ds === state.dateStr;
                return (
                  <th key={i} className={[
                    'schema-header-cell',
                    viewType==='month-columns' ? 'schema-month-col-header' :
                    viewType==='year-columns'  ? 'schema-year-col-header'  : 'schema-day-header',
                    col.isWeekend ? 'schema-weekend-header' : '',
                    ds===TODAY_STR ? 'schema-today-header' : '',
                    isTarget ? 'schema-sub-target-header' : '',
                    ds < TODAY_STR ? 'schema-past-header' : '',
                  ].filter(Boolean).join(' ')}>
                    <span className="schema-col-main">{col.header}</span>
                    {col.subHeader && <span className="schema-col-sub">{col.subHeader}</span>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {availSubs.length === 0 ? (
              <tr>
                <td colSpan={columns.length + 1} className="schema-empty-state">
                  {browseAll
                    ? 'Inga vikarier matchade filtret.'
                    : 'Inga tillgängliga vikarier hittades för det aktuella passet.'}
                </td>
              </tr>
            ) : (
              availSubs.map(sub => {
                const isExpanded   = expandedSubId === sub.id;
                const sourceDetails = SUB_DETAILS[sub.id];
                const details = sourceDetails
                  ? { ...sourceDetails, competencies: sub.competencies ?? sourceDetails.competencies }
                  : undefined;
                const competencies = sub.competencies ?? sourceDetails?.competencies ?? [];
                const ownUnitLabels = (sub.ownUnitIds ?? [])
                  .map(unitId => HOSPITAL_ORGANISATION.departments.find(department => department.id === unitId)?.label)
                  .filter((label): label is string => Boolean(label));
                const isOwnUnitCandidate = preschoolMode
                  && ownUnitLabels.length > 0
                  && (!targetUnitId || sub.ownUnitIds?.includes(targetUnitId));
                const candidateIsHourly = isHourlyCandidate(sub);
                const showAtlHours = isPermanentCandidate(sub);
                const lasHours = candidateIsHourly ? candidateLasHours(sub.id) : undefined;
                const lasPct = lasHours === undefined ? 0 : Math.round(lasHours / LAS_MAX_HOURS * 100);
                const atlHours = showAtlHours ? candidateAtlHours(sub.id, details) : undefined;
                const atlPct = atlHours === undefined ? 0 : Math.round(atlHours / ATL_MAX_HOURS * 100);
                const atlTone = atlHours === undefined ? 'green' : hourUsageTone(atlHours, ATL_MAX_HOURS);
                const lasTone = lasHours === undefined ? 'green' : hourUsageTone(lasHours, LAS_MAX_HOURS);
                const bookedShifts = bookingsByCandidate[sub.id] ?? [];

                return (
                  <React.Fragment key={sub.id}>
                    <tr
                      data-native-context-menu="true"
                      className={[
                        'schema-sub-row',
                        candidateMatches[sub.id]?.tone === 'red' ? 'schema-candidate-low-match' : '',
                        isExpanded ? 'schema-sub-row-open' : '',
                        highlightedCandidateId === sub.id ? 'schema-sub-row-selected' : relatedCandidateIds.includes(sub.id) ? 'schema-sub-row-related' : '',
                      ].filter(Boolean).join(' ')}
                      draggable={candidateMatches[sub.id]?.tone !== 'red'}
                      onDragStart={e => { if (candidateMatches[sub.id]?.tone === 'red') e.preventDefault(); else onDragStart(e, sub.id); }}
                      onContextMenu={event => openPersonContext(event, sub.id)}
                      onClick={event => {
                        if ((event.target as HTMLElement).closest('input, button, a')) return;
                        onSelectCandidate?.(sub.id);
                      }}
                    >
                      <td
                        className={['schema-employee-cell', 'schema-sub-sticky-col', 'schema-sub-person-context', isExpanded ? 'schema-sub-sticky-expanded' : ''].filter(Boolean).join(' ')}
                        data-feedback-anchor={`candidate-person:${sub.id}`}
                        data-substitute-id={sub.id}
                        onContextMenu={event => openPersonContext(event, sub.id)}
                        onDoubleClick={() => onOpenDetails(sub.id, defaultContextDate)}
                      >
                        <div className="schema-sub-name-cell">
                          <input
                            type={singleAssignment ? 'radio' : 'checkbox'}
                            name={singleAssignment ? 'schema-sub-single-assignment' : undefined}
                            data-sub-id={sub.id}
                            className="schema-sub-checkbox"
                            aria-label={`Välj ${sub.name}`}
                            checked={selectedSubIds.includes(sub.id)}
                            disabled={candidateMatches[sub.id]?.tone === 'red'}
                            onChange={() => {
                              onSelectCandidate?.(sub.id);
                              setSelectedSubIds(current => singleAssignment
                                ? [sub.id]
                                : current.includes(sub.id) ? current.filter(id => id !== sub.id) : [...current, sub.id]);
                            }}
                          />
                          <button
                            className="schema-sub-chevron"
                            onClick={() => toggleExpand(sub.id)}
                            title={isExpanded ? 'Dölj detaljer' : 'Visa detaljer'}
                          >
                            <i className={`fa-solid fa-chevron-${isExpanded ? 'down' : 'right'}`} />
                          </button>
                          <div className="schema-sub-name-block">
                           <span className={`schema-sub-name-line${unreadMessageEntities.has(`substitute:${sub.id}`) ? ' has-unread-message' : ''}`}><span className="schema-person-avatar" aria-hidden="true">{initialsFromName(sub.name)}</span><span className="schema-employee-name" title={sub.name}>
                             {sub.category === 'Samverkanspass' && <i className="schema-pool-dot" title="Samverkanspass" />}
                             {sub.name}
                             {unreadMessageEntities.has(`substitute:${sub.id}`) && <NewMessageIndicator className="schema-new-message-indicator-candidate" />}
                           </span>
                           {matchMode && candidateMatches[sub.id] && <button type="button" className={`schema-candidate-match schema-candidate-match-${candidateMatches[sub.id].tone}`} onClick={event => { event.stopPropagation(); setMatchDetailId(sub.id); }} aria-label={`Visa matchning för ${sub.name}: ${candidateMatches[sub.id].percent} procent`}>{candidateMatches[sub.id].percent}%</button>}
                           </span>
                           <span className="schema-employee-role">{sub.role}</span>
                           <span className="schema-sub-category-cost">
                             <span className="schema-sub-category-badge">{sub.category}</span>
                             {isOwnUnitCandidate && <span className="schema-sub-own-unit-badge" title={`Knyten till ${ownUnitLabels.join(', ')}`}>Egen vikarie</span>}
                             <span className={`schema-sub-cost-badge${sub.costLevel === 'Gratis' ? ' schema-sub-cost-free' : ''}`}>{sub.costLevel}</span>
                           </span>
                          </div>
                          <ContextKebabButton
                            className="schema-context-kebab-inline schema-sub-context-kebab"
                            label={`Fler åtgärder för ${sub.name}`}
                            onActivate={event => openPersonContext(event, sub.id)}
                          />
                        </div>
                      </td>
                      {columns.map((col, ci) => {
                        const ds       = toDateStr(col.date);
                        const isPast   = ds < TODAY_STR;
                        const booked   = bookedShifts.find(b => b.dateStr === ds);
                        const previousDateStr = toDateStr(addDays(col.date, -1));
                        const bookedCarry = bookedShifts.find(b => b.dateStr === previousDateStr && timeMinutes(b.end) <= timeMinutes(b.start));
                        const bookedCarryIsPast = previousDateStr < TODAY_STR;
                        const hasBooking = Boolean(booked || bookedCarry);
                        const bookingForCell = booked ?? bookedCarry;
                        const bookingKey = bookingForCell ? `${sub.id}|${bookingForCell.dateStr}` : '';
                        const isSelectedBooking = Boolean(bookingForCell && highlightedCandidateBooking?.candidateId === sub.id && highlightedCandidateBooking.dateStr === bookingForCell.dateStr);
                        const isRelatedBooking = hasBooking && (highlightedCandidateId === sub.id || relatedCandidateBookingKeys.includes(bookingKey));
                        const bookedTimeIsPast = booked ? isPast : bookedCarry ? bookedCarryIsPast : isPast;
                        const bookedTimeLabel = [
                          booked && `${booked.start}–${booked.end}`,
                          bookedCarry && `${bookedCarry.start}–${bookedCarry.end} · fortsättning`,
                        ].filter(Boolean).join(' · ');
                        const availabilityKey = substituteAvailabilityKey(sub.id, ds);
                        const absenceReason = absences[availabilityKey];
                        const explicitlyUnavailable = Object.prototype.hasOwnProperty.call(availabilityOverrides, availabilityKey)
                          && availabilityOverrides[availabilityKey] === null;
                        const avail    = !hasBooking && !absenceReason
                          ? getSubAvailability(sub.id, col.date, availabilityOverrides, absences)
                          : null;
                        const previousAvailability = !hasBooking && !absenceReason && !explicitlyUnavailable
                          && !bookedShifts.some(booking => booking.dateStr === previousDateStr)
                          ? getSubAvailability(sub.id, addDays(col.date, -1), availabilityOverrides, absences)
                          : null;
                        const carryInAvailability = carriesAvailabilityToNextDay(previousAvailability) ? previousAvailability : null;
                        const blockedIntervals = preschoolMode ? getCandidateBlockedIntervals(sub.id, col.date, bookedShifts, availabilityOverrides) : [];
                        if (preschoolMode && !careMode && explicitlyUnavailable && !hasBooking && !absenceReason) {
                          blockedIntervals.push({ startMinute: 0, endMinute: 1440, reason: 'Ej tillgänglig tid' });
                        }
                        const formatBlockedMinute = (value: number) => {
                          const clipped = Math.min(value, 1440);
                          return clipped === 1440 ? '24:00' : `${String(Math.floor(clipped / 60)).padStart(2, '0')}:${String(clipped % 60).padStart(2, '0')}`;
                        };
                        const blockedTimeLabel = blockedIntervals
                          .filter(interval => !interval.reason.startsWith('Dygnsvila'))
                          .map(interval => `Ej tillgänglig tid ${formatBlockedMinute(interval.startMinute)}–${formatBlockedMinute(interval.endMinute)}`)
                          .join(', ');
                        const isTarget = !browseAll && state && ds === state.dateStr;
                        const canDragAvailability = !isPast && candidateMatches[sub.id]?.tone !== 'red';
                        const availabilityDragProps = {
                          draggable: canDragAvailability,
                          onDragStart: (event: React.DragEvent<HTMLSpanElement>) => {
                            event.stopPropagation();
                            if (canDragAvailability) onDragStartAvailability(event, sub.id, ds);
                            else event.preventDefault();
                          },
                        };

                        // 24 h proportional bar helpers
                        const bar24 = (startH: number, startM: number, endH: number, endM: number, cls: string, blocked: CandidateBlockedInterval[] = [], requestedPart: 'auto' | 'whole' | 'start' | 'carry' = 'auto') => {
                          const startMinutes = startH * 60 + startM;
                          const endMinutes = endH * 60 + endM;
                          const left  = startMinutes / 1440 * 100;
                          const crossesMidnight = endMinutes <= startMinutes;
                          const width = (endMinutes - startMinutes) / 1440 * 100;
                          const fill = (part: 'whole' | 'start' | 'carry', style: React.CSSProperties) => {
                            const alignedStyle = part === 'carry'
                              ? { ...style, left: 'calc(0% - 1px)', width: `calc(${style.width} + 1px)` }
                              : part === 'start'
                                ? { ...style, width: `calc(${style.width} + 1px)` }
                                : style;
                            return <div className={`schema-sub-bar24-fill ${cls} schema-sub-bar24-part-${part}`} style={alignedStyle} />;
                          };
                          const part = requestedPart === 'auto' ? crossesMidnight ? 'start' : 'whole' : requestedPart;
                          return (
                            <div className="schema-sub-bar24-wrap">
                              {(part === 'start' || requestedPart === 'auto' && crossesMidnight) && <>
                                {fill('start', { left: `${left}%`, width: `${100-left}%` })}
                              </>}
                              {(part === 'carry' || requestedPart === 'auto' && crossesMidnight) && <>
                                {fill('carry', { left: 0, width: `${Math.max(endMinutes/1440*100, 1)}%` })}
                              </>}
                              {part === 'whole' && !crossesMidnight && fill('whole', { left: `${left}%`, width: `${Math.max(width, 1)}%` })}
                              {blocked.map((interval, intervalIndex) => <span
                                key={`${interval.reason}-${intervalIndex}`}
                                className={`schema-sub-bar24-blocked${interval.reason.startsWith('Dygnsvila') ? ' schema-sub-bar24-blocked-rest' : interval.reason === 'Ej tillgänglig tid' ? ' schema-sub-bar24-blocked-unavailable' : ''}`}
                                style={{ left: `${interval.startMinute / 1440 * 100}%`, width: `${Math.max((interval.endMinute - interval.startMinute) / 1440 * 100, 0.7)}%` }}
                                title={`${interval.reason}: ${formatBlockedMinute(interval.startMinute)}–${formatBlockedMinute(interval.endMinute)}`}
                              />)}
                            </div>
                          );
                        };
                        const hospitalRangeStyle = (startMinute: number, endMinute: number, continuesFromPrevious = false, continuesIntoNext = false): React.CSSProperties => {
                          const left = startMinute / 1440 * 100;
                          const width = Math.max((endMinute - startMinute) / 1440 * 100, 0.7);
                          const overlap = Number(continuesFromPrevious) + Number(continuesIntoNext);
                          return {
                            left: continuesFromPrevious ? `calc(${left}% - 1px)` : `${left}%`,
                            width: overlap ? `calc(${width}% + ${overlap}px)` : `${width}%`,
                          };
                        };
                        const hospitalAvailabilityBars = (availability: SubAvailability, portion: 'start' | 'carry' = 'start') => {
                          const startMinute = availability.startH * 60 + availability.startM;
                          const endMinute = availability.endH * 60 + availability.endM;
                          const crossesMidnight = endMinute <= startMinute;
                          if (portion === 'carry') return crossesMidnight ? <span
                            className="schema-activity-availability-window schema-sub-candidate-availability-carry"
                            style={hospitalRangeStyle(0, endMinute, true)}
                            title={`${fmtAvailTime(availability)} · fortsättning från föregående dag`}
                            draggable={!bookedCarryIsPast && canDragAvailability}
                            onDragStart={event => onDragStartAvailability(event, sub.id, previousDateStr)}
                          /> : null;
                          return crossesMidnight ? <span
                            className="schema-activity-availability-window schema-sub-candidate-availability-start"
                            style={hospitalRangeStyle(startMinute, 1440, false, true)}
                            title={`${fmtAvailTime(availability)} · fortsätter nästa dag`}
                            {...availabilityDragProps}
                          /> : <span className="schema-activity-availability-window" style={hospitalRangeStyle(startMinute, endMinute)} title={`${fmtAvailTime(availability)} · Dra till ett pass`} {...availabilityDragProps} />;
                        };
                        const hospitalBookingBars = (booking: SubBookedShift, portion: 'start' | 'carry') => {
                          const bookingStart = timeMinutes(booking.start);
                          const bookingEnd = timeMinutes(booking.end);
                          const bookingCrossesMidnight = bookingEnd <= bookingStart;
                          const activities = booking.activities ?? [];
                          if (activities.length === 0) {
                            if (portion === 'carry' && !bookingCrossesMidnight) return null;
                            const start = portion === 'carry' ? 0 : bookingStart;
                            const end = portion === 'carry' ? bookingEnd : bookingCrossesMidnight ? 1440 : bookingEnd;
                            const continuesFromPrevious = portion === 'carry';
                            const continuesIntoNext = portion === 'start' && bookingCrossesMidnight;
                            return <div
                              key={`${booking.dateStr}-${portion}-generic`}
                              className={`schema-activity-bar schema-sub-candidate-booking-bar${continuesFromPrevious ? ' schema-activity-bar-carry schema-activity-bar-end-cap' : continuesIntoNext ? ' schema-activity-bar-start-cap schema-activity-bar-overflow-start' : ' schema-activity-bar-start-cap schema-activity-bar-end-cap'}`}
                              style={hospitalRangeStyle(start, end, continuesFromPrevious, continuesIntoNext)}
                              aria-label={`Bokning ${booking.start}–${booking.end}${continuesFromPrevious ? ', fortsättning från föregående dag' : ''}`}
                              title={`Bokning · ${booking.start}–${booking.end}`}
                            >{careMode && end - start >= 180 && <span>Bokad</span>}</div>;
                          }
                          const visibleActivities = activities.flatMap((activity, index) => {
                            const activityStart = timeMinutes(activity.start);
                            const activityEnd = timeMinutes(activity.end);
                            const activityCrossesMidnight = activityEnd <= activityStart;
                            if (portion === 'carry' && !activityCrossesMidnight) return [];
                            const start = portion === 'carry' ? 0 : activityStart;
                            const end = portion === 'carry' ? activityEnd : activityCrossesMidnight ? 1440 : activityEnd;
                            if (end <= start) return [];
                            return [{ activity, index, start, end, activityCrossesMidnight }];
                          });
                          return visibleActivities.map((segment, segmentIndex) => {
                            const continuesFromPrevious = portion === 'carry';
                            const continuesIntoNext = portion === 'start' && segment.activityCrossesMidnight;
                            const startsPass = portion === 'start' && segment.index === 0;
                            const endsPass = portion === 'carry'
                              ? segmentIndex === visibleActivities.length - 1
                              : segment.index === activities.length - 1 && !segment.activityCrossesMidnight;
                            const segmentWidthPct = (segment.end - segment.start) / 1440 * 100;
                            return <div
                              key={`${booking.dateStr}-${segment.activity.id}-${portion}`}
                              className={`schema-activity-bar ${HOSPITAL_ACTIVITY_TYPES[segment.activity.kind].className}${startsPass ? ' schema-activity-bar-start-cap' : ''}${endsPass ? ' schema-activity-bar-end-cap' : ''}${continuesFromPrevious ? ' schema-activity-bar-carry' : continuesIntoNext ? ' schema-activity-bar-overflow-start' : ''}`}
                              style={hospitalRangeStyle(segment.start, segment.end, continuesFromPrevious, continuesIntoNext)}
                              aria-label={`${segment.activity.label}, ${segment.activity.start}–${segment.activity.end}${continuesFromPrevious ? ', fortsättning från föregående dag' : ''}`}
                              title={`${segment.activity.label} · ${segment.activity.start}–${segment.activity.end}`}
                            >
                              {(continuesFromPrevious || segmentWidthPct >= 12) && <span>{HOSPITAL_ACTIVITY_ABBREVIATIONS[segment.activity.kind]}</span>}
                            </div>;
                          });
                        };

                        return (
                          <td key={ci} data-feedback-anchor={`candidate-cell:${sub.id}:${ds}`} className={[
                            'schema-sub-avail-cell',
                            hasBooking ? 'schema-sub-booked-cell' : '',
                            viewType==='month-columns' ? 'schema-month-col-cell' :
                            viewType==='year-columns'  ? 'schema-year-col-cell'  : 'schema-day-cell',
                            col.isWeekend ? 'schema-weekend-cell' : '',
                            isTarget ? 'schema-sub-target-col' : '',
                            isPast ? 'schema-sub-past-cell' : '',
                            absenceReason ? 'schema-sub-sick-cell' : '',
                            isSelectedBooking ? 'schema-sub-booking-selected' : isRelatedBooking ? 'schema-sub-booking-related' : '',
                            'schema-sub-availability-context',
                          ].filter(Boolean).join(' ')}>
                            {preschoolMode && viewType !== 'year-columns' && !hasBooking && !absenceReason && <>
                              {(!careMode || explicitlyUnavailable) && <DayCellBand start="00:00" end="24:00" tone="unavailable" />}
                              {avail && <DayCellBand {...availabilityInterval(avail)} tone="available" portion="start" />}
                              {carryInAvailability && <DayCellBand {...availabilityInterval(carryInAvailability)} tone="available" portion="carry" />}
                              {blockedIntervals.filter(interval => !careMode || (!explicitlyUnavailable && interval.reason === 'Ej tillgänglig tid')).map((interval, index) => <DayCellBand key={`blocked-${index}`}
                                start={formatBlockedMinute(interval.startMinute)} end={formatBlockedMinute(interval.endMinute)} tone="unavailable" />)}
                            </>}
                            <div
                              className="schema-sub-availability-hitarea"
                              data-substitute-id={sub.id}
                              data-date-str={ds}
                              title={careMode && !hasBooking && !absenceReason && !avail && !carryInAvailability && !explicitlyUnavailable && blockedIntervals.length === 0 ? 'Ingen tillgänglighet angiven' : undefined}
                              onClick={event => {
                                event.stopPropagation();
                                bookingForCell ? onSelectCandidateBooking?.(sub.id, bookingForCell) : onSelectCandidate?.(sub.id);
                              }}
                              onContextMenu={event => openAvailabilityContext(event, sub.id, ds, isPast, hasBooking)}
                              onDoubleClick={() => onOpenDetails(sub.id, ds)}
                            >
                            {preschoolMode && viewType !== 'year-columns' ? (
                              <div className={`schema-activity-timeline schema-activity-timeline-candidate schema-sub-candidate-timeline${isPast ? ' schema-activity-timeline-past' : ''}`}>
                                <div className="schema-activity-lanes">
                                  <div className="schema-activity-row">
                                    {!absenceReason && booked && hospitalBookingBars(booked, 'start')}
                                    {!absenceReason && bookedCarry && hospitalBookingBars(bookedCarry, 'carry')}
                                    {!hasBooking && !absenceReason && avail && hospitalAvailabilityBars(avail)}
                                    {!hasBooking && !absenceReason && carryInAvailability && hospitalAvailabilityBars(carryInAvailability, 'carry')}
                                    {!hasBooking && !absenceReason && !avail && !carryInAvailability && !careMode && <span
                                      className="schema-activity-availability-window schema-sub-candidate-unavailable-window"
                                      style={{ left: '0%', width: '100%' }}
                                      title="Ej tillgänglig hela dagen"
                                      aria-label="Ej tillgänglig hela dagen"
                                    />}
                                    {blockedIntervals.some(interval => !careMode || interval.reason.startsWith('Dygnsvila')) && <div className="schema-sub-candidate-blocked-layer" aria-label={blockedTimeLabel}>
                                      {blockedIntervals.filter(interval => !careMode || interval.reason.startsWith('Dygnsvila')).map((interval, intervalIndex) => <span
                                        key={`${interval.reason}-${intervalIndex}`}
                                        className={`schema-sub-bar24-blocked${interval.reason.startsWith('Dygnsvila') ? ' schema-sub-bar24-blocked-rest' : interval.reason === 'Ej tillgänglig tid' ? ' schema-sub-bar24-blocked-unavailable' : ''}`}
                                        style={{ left: `${interval.startMinute / 1440 * 100}%`, width: `${Math.max((interval.endMinute - interval.startMinute) / 1440 * 100, 0.7)}%` }}
                                        title={`${interval.reason}: ${formatBlockedMinute(interval.startMinute)}–${formatBlockedMinute(interval.endMinute)}`}
                                      />)}
                                    </div>}
                                  </div>
                                </div>
                                <div className="schema-activity-captions schema-activity-captions-hospital">
                                  {hasBooking && <span className="schema-activity-time-line"><span className="schema-activity-total-time">{bookedTimeLabel}</span></span>}
                                  {!hasBooking && !absenceReason && avail && <span className="schema-activity-time-line"><span className="schema-activity-total-time">{fmtAvailTime(avail)}</span></span>}
                                  {!hasBooking && !absenceReason && !avail && carryInAvailability && <span className="schema-activity-time-line"><span className="schema-activity-total-time">00:00–{availabilityInterval(carryInAvailability).end} · fortsättning</span></span>}
                                  {absenceReason && <span className="schema-activity-absence-caption">{absenceReason}</span>}
                                </div>
                              </div>
                            ) : absenceReason ? (
                              <span className="schema-sub-sick-label"><i className="fa-solid fa-calendar-xmark" /> {absenceReason}</span>
                            ) : hasBooking ? (
                              <>
                                {booked && viewType !== 'year-columns' && (() => {
                                  const [bsH, bsM] = booked.start.split(':').map(Number);
                                  const [beH, beM] = booked.end.split(':').map(Number);
                                  const crossesMidnight = timeMinutes(booked.end) <= timeMinutes(booked.start);
                                  return bar24(bsH, bsM, beH, beM, `schema-sub-bar24-booked${isPast ? ' schema-sub-bar24-past-booked' : ''}`, blockedIntervals, crossesMidnight ? 'start' : 'whole');
                                })()}
                                {bookedCarry && viewType !== 'year-columns' && (() => {
                                  const [beH, beM] = bookedCarry.end.split(':').map(Number);
                                  return bar24(0, 0, beH, beM, `schema-sub-bar24-booked${bookedCarryIsPast ? ' schema-sub-bar24-past-booked' : ''}`, blockedIntervals, 'carry');
                                })()}
                                {viewType === 'day-columns' && (
                                  <>
                                    <span className={`schema-sub-cell-time${bookedTimeIsPast ? ' schema-sub-cell-time-past' : ''}`}>{bookedTimeLabel}</span>
                                    {blockedTimeLabel && <span className="schema-sub-blocked-time-label">{blockedTimeLabel}</span>}
                                  </>
                                )}
                              </>
                            ) : avail ? (
                              viewType === 'year-columns' ? (
                                <span className={`schema-sub-avail-time${isPast ? ' schema-sub-avail-time-past' : ''}`}>
                                  {subAvailabilityDurationPct(avail)}%
                                </span>
                              ) : (
                                <>
                                  {bar24(avail.startH, avail.startM, avail.endH, avail.endM, isPast ? 'schema-sub-bar24-past' : sub.category === 'Tillgänglig medarbetare' ? 'schema-sub-bar24-self-avail' : 'schema-sub-bar24-avail', blockedIntervals)}
                                  {viewType === 'day-columns' && (
                                    <>
                                      <span className={`schema-sub-cell-time${isPast ? ' schema-sub-avail-time-past' : ''}`}>
                                        {fmtAvailTime(avail)}
                                      </span>
                                      {blockedTimeLabel && <span className="schema-sub-blocked-time-label">{blockedTimeLabel}</span>}
                                    </>
                                  )}
                                </>
                              )
                            ) : (
                              <>
                                {(!careMode || explicitlyUnavailable) && bar24(0, 0, 24, 0, 'schema-sub-bar24-unavailable', blockedIntervals, 'whole')}
                                {careMode && !explicitlyUnavailable && blockedIntervals.length > 0 && bar24(0, 0, 24, 0, 'schema-sub-bar24-empty', blockedIntervals, 'whole')}
                              </>
                            )}
                            </div>
                          </td>
                        );
                      })}
                    </tr>

                    {/* Expanded detail panel */}
                    {isExpanded && (
                      <tr className="schema-sub-expand-row">
                        <td colSpan={columns.length + 1} className="schema-sub-expand-cell">
                          <div className="schema-sub-expand-content">
                            {/* ATL hours */}
                            {showAtlHours && atlHours !== undefined && (
                              <div className="schema-sub-expand-section">
                                <span className="schema-sub-expand-label">ATL-timmar</span>
                                <div className="schema-sub-atl-wrap">
                                  <div className="schema-sub-atl-track">
                                    <div
                                      className={`schema-sub-atl-fill schema-sub-hours-fill-${atlTone}`}
                                      style={{ width: `${atlPct}%` }}
                                    />
                                  </div>
                                  <span className="schema-sub-atl-count">{atlHours}/{ATL_MAX_HOURS} h</span>
                                </div>
                              </div>
                            )}
                            {lasHours !== undefined && (
                              <div className="schema-sub-expand-section">
                                <span className="schema-sub-expand-label">LAS-timmar</span>
                                <div className="schema-sub-atl-wrap">
                                  <div className="schema-sub-atl-track"><div className={`schema-sub-atl-fill schema-sub-hours-fill-${lasTone}`} style={{ width: `${lasPct}%` }} /></div>
                                  <span className="schema-sub-atl-count">{lasHours}/{LAS_MAX_HOURS} h</span>
                                </div>
                              </div>
                            )}

                            {/* Competencies */}
                            {competencies.length > 0 && (
                              <div className="schema-sub-expand-section">
                                <span className="schema-sub-expand-label">Kompetenser</span>
                                <div className="schema-sub-comp-list">
                                  {competencies.slice(0, 3).map(c => (
                                    <span key={c} className="schema-sub-comp-badge">{c}</span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Contact */}
                            {details && (
                              <div className="schema-sub-expand-section">
                                <span className="schema-sub-expand-label">Kontakt</span>
                                <div className="schema-sub-contact-list">
                                  <span className="schema-sub-contact-item">
                                    <i className="fa-solid fa-phone" />
                                    <span>{details.phone}</span>
                                    <a href={`tel:${details.phone.replace(/\s/g,'')}`} className="schema-sub-action-btn" title="Ring">
                                      <i className="fa-solid fa-phone-arrow-up-right" />
                                    </a>
                                    <a href={`sms:${details.phone.replace(/\s/g,'')}`} className="schema-sub-action-btn" title="Skicka SMS">
                                      <i className="fa-regular fa-message" />
                                    </a>
                                  </span>
                                  <span className="schema-sub-contact-item">
                                    <i className="fa-solid fa-envelope" />
                                    <span>{details.email}</span>
                                    <a href={`mailto:${details.email}`} className="schema-sub-action-btn" title="Skicka e-post">
                                      <i className="fa-solid fa-arrow-up-right-from-square" />
                                    </a>
                                  </span>
                                </div>
                              </div>
                            )}

                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {contextMenuPosition && (
        <div
          className="schema-sub-context-menu"
          role="menu"
          style={{ left: contextMenuPosition.x, top: contextMenuPosition.y }}
          onMouseDown={event => event.stopPropagation()}
          onContextMenu={event => event.preventDefault()}
        >
          {contextActions.map(action => (
            <button key={action.id} type="button" className={action.beginGroup ? 'schema-sub-context-menu-separator' : ''} onClick={() => handleContextAction({ itemData: action })} role="menuitem">
              <i className={`fa-solid fa-${action.icon}`} /> {action.text}
            </button>
          ))}
        </div>
      )}
      {matchDetailId && candidateMatches[matchDetailId] && <Popup
        visible={true} onHiding={() => setMatchDetailId(null)} title={`Matchning · ${candidates.find(candidate => candidate.id === matchDetailId)?.name ?? 'Kandidat'}`}
        width={480} height="auto" showCloseButton={true} dragEnabled={false}
        wrapperAttr={{ class: 'schema-candidate-match-popup', 'data-feedback-dialog-type': 'candidate-match' }}
      >
        <div className="schema-candidate-match-detail">
          <p><strong className={`schema-candidate-match schema-candidate-match-${candidateMatches[matchDetailId].tone}`}>{candidateMatches[matchDetailId].percent}%</strong> för {state?.shift.start}–{state?.shift.end} den {state?.dateStr}</p>
          {candidateMatches[matchDetailId].blocker && <p className="schema-candidate-match-blocker">Spärr: {candidateMatches[matchDetailId].blocker}. Matchningen begränsas till högst 39 %.</p>}
          <ul>{candidateMatches[matchDetailId].criteria.map(criterion => <li key={criterion.label}><span><strong>{criterion.label}</strong><small>{criterion.detail}</small></span><b>{criterion.achieved}/{criterion.possible}</b></li>)}</ul>
          <p className="schema-candidate-match-method">Förslag till viktning: roll 30, tillgänglig tid 35, kompetenser 20, enhet 10 och inskolning/utdrag 5 poäng. Grönt ≥ 75 %, gult 50–74 %, rött &lt; 50 %.</p>
        </div>
      </Popup>}
      {categoryFilterOpen && categoryFilterBounds && typeof document !== 'undefined' && createPortal(
        <div
          ref={categoryFilterPopupRef}
          className="schema-sub-category-filter-list schema-sub-category-filter-portal"
          role="group"
          aria-label={preschoolMode ? 'Kandidatkategorier' : 'Vikariekategorier'}
          style={{ top: categoryFilterBounds.top, left: categoryFilterBounds.left, width: categoryFilterBounds.width }}
          onMouseDown={event => event.stopPropagation()}
        >
          {candidateCategories.map(category => <label key={category.id}>
            <input
              type="checkbox"
              checked={filterCategories.includes(category.id)}
              onChange={() => setFilterCategories(current => current.includes(category.id)
                ? current.filter(value => value !== category.id)
                : [...current, category.id])}
            />
            <span>{category.label}</span>
          </label>)}
          {filterCategories.length > 0 && <button type="button" className="schema-sub-category-filter-clear" onClick={() => setFilterCategories([])}>
            {preschoolMode ? 'Rensa' : 'Rensa kategorier'}
          </button>}
        </div>,
        document.body,
      )}
    </div>
  );
}

// ─── Confirm-assign dialog ────────────────────────────────────────────────────

function ConfirmAssignDialogInner({ state, onConfirm, onCancel }: {
  state: ConfirmState;
  onConfirm: (msg: string) => void;
  onCancel: () => void;
}) {
  const [msg, setMsg] = useState('');
  const [unit, setUnit] = useState(state.unit);
  const title = state.directAssignment
    ? 'Bekräfta direkt tillsättning'
    : state.costApproval
    ? 'Bekräfta kostnad'
    : state.targetActivityLabel
      ? `Skicka förfrågan · ${state.targetActivityLabel}`
      : state.fillType === 'substitute' ? 'Skicka förfrågan' : 'Boka extrapass';
  return (
    <Popup visible={true} onHiding={onCancel} title={title} width={500} height="auto" showCloseButton={true} dragEnabled={false} wrapperAttr={{ 'data-feedback-dialog-type': 'confirm-assignment' }}>
      <div className="schema-dialog-content">
        {state.costApproval && <p className="schema-cost-approval-note">Ingen kostnadsfri vikarie är tillgänglig. Vill du tillsätta kandidaten nedan trots kostnaden?</p>}
        <div className="schema-confirm-details">
          <div className="schema-confirm-row">
            <i className="fa-solid fa-calendar-days" />
            <span>{state.targetDateStr}</span>
          </div>
          <div className="schema-confirm-row">
            <i className="fa-solid fa-clock" />
            <span>{state.targetShift.start}–{state.targetShift.end}</span>
          </div>
          {state.targetActivityLabel && <div className="schema-confirm-row"><i className="fa-solid fa-shapes" /><span>Vikarie för aktiviteten <strong>{state.targetActivityLabel}</strong></span></div>}
          <div className="schema-confirm-row">
            <i className="fa-solid fa-user-plus" />
            <div className="schema-confirm-subs">
              {state.substitutes.map((s, i) => (
                <div key={i} className="schema-confirm-sub-item">
                  <strong>{s.name}</strong>
                  <span> · {s.role} · {s.category} · {s.costLevel}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="schema-confirm-row">
            <i className="fa-solid fa-building" />
            {state.unitLocked ? <span>Enhet · {state.unit}</span> : <label>Enhet<select value={unit} onChange={e => setUnit(e.currentTarget.value)}>{SUBSTITUTE_UNITS.map(option => <option key={option.id} value={option.label}>{option.label}</option>)}</select></label>}
          </div>
        </div>
        {!state.costApproval && <>
          <div className="schema-confirm-note-label">Ytterligare information</div>
          <TextArea
            value={msg}
            onValueChanged={e => setMsg(e.value ?? '')}
            height={90}
            stylingMode="outlined"
            placeholder="Skriv eventuell information till vikarien..."
          />
        </>}
        <div className="schema-dialog-actions">
          <button className="btn-primary" disabled={!state.unitLocked && !unit} onClick={() => onConfirm(msg)}>{state.directAssignment ? 'Tillsätt direkt' : state.costApproval ? 'Godkänn och tillsätt' : 'Skicka'}</button>
          <button className="btn-secondary" onClick={onCancel}>{state.costApproval ? 'Avstå' : 'Avbryt'}</button>
        </div>
      </div>
    </Popup>
  );
}

function ConfirmAssignDialog({ state, onConfirm, onCancel }: {
  state: ConfirmState | null;
  onConfirm: (msg: string) => void;
  onCancel: () => void;
}) {
  if (!state) return null;
  return <ConfirmAssignDialogInner state={state} onConfirm={onConfirm} onCancel={onCancel} />;
}

function OpenRequestDialog({ state, onConfirm, onCancel, roleOptions = SUBSTITUTE_ROLES, unitOptions = SUBSTITUTE_UNITS }: {
  state: OpenRequestState | null;
  onConfirm: (dateStr: string, shift: Shift, role: string, unit: string) => void;
  onCancel: () => void;
  roleOptions?: Array<{ id: string; label: string }>;
  unitOptions?: Array<{ id: string; label: string }>;
}) {
  const [dateStr, setDateStr] = useState(state?.dateStr ?? TODAY_STR);
  const [start, setStart] = useState(state?.shift.start ?? '08:00');
  const [end, setEnd] = useState(state?.shift.end ?? '17:00');
  const [role, setRole] = useState(state?.role ?? roleOptions[0]?.id ?? '');
  const [unit, setUnit] = useState(state?.unit ?? unitOptions[0]?.label ?? '');
  useEffect(() => {
    if (!state) return;
    setDateStr(state.dateStr);
    setStart(state.shift.start);
    setEnd(state.shift.end);
    setRole(state.role);
    setUnit(state.unit);
  }, [state]);
  if (!state) return null;
  return (
    <Popup visible={true} onHiding={onCancel} title="Skicka förfrågan" width={540} height="auto" showCloseButton={true} dragEnabled={false} wrapperAttr={{ 'data-feedback-dialog-type': 'open-request' }}>
      <div className="schema-dialog-content">
        <p>Ingen specifik passcell är vald. Ange när förfrågan gäller.</p>
        <div className="schema-order-time-fields">
          <label>Datum<input type="date" value={dateStr} onChange={e => setDateStr(e.currentTarget.value)} /></label>
          <label>Starttid<input type="time" value={start} onChange={e => setStart(e.currentTarget.value)} /></label>
          <label>Sluttid<input type="time" value={end} onChange={e => setEnd(e.currentTarget.value)} /></label>
        </div>
        <label className="schema-open-request-role">Roll
          <select value={role} onChange={e => setRole(e.currentTarget.value)}>
            {roleOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>
        <label className="schema-open-request-role">Enhet
          <select value={unit} onChange={e => setUnit(e.currentTarget.value)}>
            {unitOptions.map(option => <option key={option.id} value={option.label}>{option.label}</option>)}
          </select>
        </label>
        <div className="schema-confirm-details">
          <div className="schema-confirm-row"><i className="fa-solid fa-user-plus" /><span>{state.substitutes.length} markerade vikarier: {state.substitutes.map(sub => sub.name).join(', ')}</span></div>
        </div>
        <div className="schema-dialog-actions">
          <button className="btn-primary" disabled={!dateStr || !start || !end || !role || !unit} onClick={() => onConfirm(dateStr, { type: 'day', start, end }, role, unit)}>Skicka</button>
          <button className="btn-secondary" onClick={onCancel}>Avbryt</button>
        </div>
      </div>
    </Popup>
  );
}

function ResourceOrderDialogInner({ state, onConfirm, onCancel, careMode = false }: {
  state: ResourceOrderDialogState;
  onConfirm: (shift: Shift, msg: string) => void;
  onCancel: () => void;
  careMode?: boolean;
}) {
  const [msg, setMsg] = useState('');
  const [start, setStart] = useState(state.shift.start);
  const [end, setEnd] = useState(state.shift.end);
  const resourceLabel = state.resourceType === 'vikarie' ? 'Vikarie' : 'Extrapass';
  return (
    <Popup visible={true} onHiding={onCancel} title={careMode ? 'Beställ resurs' : 'Bemanna med resurs'} width={500} height="auto" showCloseButton={true} dragEnabled={false} wrapperAttr={{ 'data-feedback-dialog-type': 'resource-order' }}>
      <div className="schema-dialog-content">
        <div className="schema-confirm-details">
          <div className="schema-confirm-row">
            <i className="fa-solid fa-cart-shopping" />
            <span>{resourceLabel}</span>
          </div>
          <div className="schema-confirm-row">
            <i className="fa-solid fa-calendar-days" />
            <span>{state.dateStr}</span>
          </div>
          <div className="schema-confirm-row">
            <i className="fa-solid fa-clock" />
            <div className="schema-order-time-fields">
              <label>Starttid<input type="time" value={start} onChange={e => setStart(e.currentTarget.value)} /></label>
              <label>Sluttid<input type="time" value={end} onChange={e => setEnd(e.currentTarget.value)} /></label>
            </div>
          </div>
          <div className="schema-confirm-row">
            <i className="fa-solid fa-user" />
            <div className="schema-confirm-subs"><strong>{state.personName}</strong><span> · {state.role}</span></div>
          </div>
        </div>
        <div className="schema-confirm-note-label">Ytterligare information till den hanterande enheten</div>
        <TextArea
          value={msg}
          onValueChanged={e => setMsg(e.value ?? '')}
          height={90}
          stylingMode="outlined"
          placeholder={careMode ? 'Skriv eventuell information till beställningen...' : 'Skriv eventuell information om bemanningen...'}
        />
        <div className="schema-dialog-actions">
          <button className="btn-primary" onClick={() => onConfirm({ ...state.shift, start, end }, msg)}>{careMode ? 'Beställ' : 'Bemanna'}</button>
          <button className="btn-secondary" onClick={onCancel}>Avbryt</button>
        </div>
      </div>
    </Popup>
  );
}

function ResourceOrderDialog({ state, onConfirm, onCancel, careMode = false }: {
  state: ResourceOrderDialogState | null;
  onConfirm: (shift: Shift, msg: string) => void;
  onCancel: () => void;
  careMode?: boolean;
}) {
  if (!state) return null;
  return <ResourceOrderDialogInner state={state} onConfirm={onConfirm} onCancel={onCancel} careMode={careMode} />;
}

interface NewCareVacancyInput {
  unitId: string;
  role: string;
  dateStr: string;
  shift: Shift;
  activities: Array<{ kind: ActivityKind; label: string; start: string; end: string }>;
}

function careStaffingInput(item: ResourceNeed | ResourceOrder, fallbackActivities: ScheduleActivity[] = []): NewCareVacancyInput {
  return {
    unitId: careItemUnitId(item) ?? '',
    role: item.role,
    dateStr: item.dateStr,
    shift: item.shift,
    activities: (item.activities ?? fallbackActivities).map(({ kind, label, start, end }) => ({ kind, label, start, end })),
  };
}

function CareStaffingDetails({ initial, units, defaultUnitId, canEdit = false, onSave, onCancel, assignmentNeedsReview = false, onConfirmAssignment, formId, footerActions = false, onDirtyChange, absenceInfo, onOpenAbsentPerson, hideActivities = false }: {
  initial?: NewCareVacancyInput;
  units: CareUnit[];
  defaultUnitId: string;
  canEdit?: boolean;
  onSave?: (value: NewCareVacancyInput, afterCreateAction?: ResourceNeedActionId) => void;
  onCancel?: () => void;
  assignmentNeedsReview?: boolean;
  onConfirmAssignment?: () => void;
  formId?: string;
  footerActions?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  absenceInfo?: { personId: string; personName: string; reason?: AbsenceReason };
  onOpenAbsentPerson?: (personId: string) => void;
  hideActivities?: boolean;
}) {
  const creating = !initial;
  const editing = creating || canEdit;
  const [unitId, setUnitId] = useState(initial?.unitId ?? defaultUnitId);
  const [role, setRole] = useState(initial?.role ?? Object.keys(units.find(unit => unit.id === defaultUnitId)?.roles ?? {})[0] ?? '');
  const [dateStr, setDateStr] = useState(initial?.dateStr ?? TODAY_STR);
  const [start, setStart] = useState(initial?.shift.start ?? '08:00');
  const [end, setEnd] = useState(initial?.shift.end ?? '17:00');
  const [activities, setActivities] = useState<Array<{ id: number; kind: ActivityKind; start: string; end: string }>>(
    () => initial ? initial.activities.map(({ kind, start: activityStart, end: activityEnd }, index) => ({ id: index + 1, kind, start: activityStart, end: activityEnd }))
      : [{ id: 1, kind: 'outdoors', start: '08:00', end: '17:00' }],
  );
  const [error, setError] = useState('');
  const nextActivityId = useRef(activities.length + 1);
  const unit = units.find(item => item.id === unitId);
  const unitName = CARE_UNIT_BY_ID.get(unitId)?.name ?? unit?.name ?? 'Okänd enhet';
  const roles = Object.entries(unit?.roles ?? {}).filter(([, count]) => count > 0).map(([name]) => name);
  const changed = !initial || unitId !== initial.unitId || role !== initial.role || dateStr !== initial.dateStr
    || start !== initial.shift.start || end !== initial.shift.end
    || JSON.stringify(activities.map(({ kind, start: activityStart, end: activityEnd }) => ({ kind, start: activityStart, end: activityEnd })))
      !== JSON.stringify(initial.activities.map(({ kind, start: activityStart, end: activityEnd }) => ({ kind, start: activityStart, end: activityEnd })));
  const validBasics = Boolean(unit && role && dateStr && (dateStr >= TODAY_STR || dateStr === initial?.dateStr) && start && end && start !== end);
  const validActivities = activities.every(activity => activity.start && activity.end && activity.start !== activity.end);
  const validDraft = validBasics && validActivities && (!creating || activities.length > 0);
  const value: NewCareVacancyInput = {
    unitId, role, dateStr,
    shift: { type: timeMinutes(start) >= 20 * 60 ? 'night' : timeMinutes(start) >= 14 * 60 ? 'evening' : 'day', start, end },
    activities: activities.map(({ kind, start: activityStart, end: activityEnd }) => ({ kind, label: CARE_ACTIVITY_TYPES[kind].label, start: activityStart, end: activityEnd })),
  };
  const valueKey = JSON.stringify(value);
  const lastAutoSaved = useRef('');
  useEffect(() => { onDirtyChange?.(!creating && editing && changed && !validDraft); }, [changed, creating, editing, validDraft, onDirtyChange]);
  useEffect(() => {
    if (creating || !editing || !changed || !validDraft || !onSave || lastAutoSaved.current === valueKey) return;
    lastAutoSaved.current = valueKey;
    onSave(value);
  }, [creating, editing, changed, validDraft, valueKey, onSave]);
  const save = (afterCreateAction?: ResourceNeedActionId) => {
    if (!validBasics) {
      setError('Välj enhet, roll, ett giltigt datum och giltiga passtider.'); return;
    }
    if (creating && activities.length === 0) { setError('Lägg till minst en aktivitet.'); return; }
    if (!validActivities) { setError('Varje aktivitet behöver giltiga tider.'); return; }
    onSave?.(value, afterCreateAction);
    setError('');
  };
  const updateActivity = (id: number, patch: Partial<typeof activities[number]>) => {
    setActivities(current => current.map(activity => activity.id === id ? { ...activity, ...patch } : activity));
    setError('');
  };

  return <div className="care-staffing-details">
    {assignmentNeedsReview && <div className="care-staffing-review" role="status">Tillsättningen behöver bekräftas efter ändringen.
      {onConfirmAssignment && <button type="button" className="btn-secondary" onClick={onConfirmAssignment}>Bekräfta tillsättning</button>}
    </div>}
    {editing ? <form id={formId} onSubmit={event => {
      event.preventDefault();
      const action = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value as ResourceNeedActionId | undefined;
      save(action || undefined);
    }}>
      <DetailSection title="Bemanningsuppgifter" icon="fa-calendar-day">
        <div className="schema-create-vacancy-basics">
          <label>Enhet<select value={unitId} onChange={event => {
            const nextUnitId = event.currentTarget.value;
            setUnitId(nextUnitId);
            setRole(Object.keys(units.find(item => item.id === nextUnitId)?.roles ?? {})[0] ?? '');
            setError('');
          }}>{units.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>Roll<select value={role} onChange={event => { setRole(event.currentTarget.value); setError(''); }}>
            {roles.includes(role) ? null : <option value={role}>{role}</option>}
            {roles.map(item => <option key={item} value={item}>{item}</option>)}
          </select></label>
          <label>Startdatum<input type="date" min={dateStr < TODAY_STR ? dateStr : TODAY_STR} value={dateStr} onChange={event => { setDateStr(event.currentTarget.value); setError(''); }} /></label>
          <label>Starttid<input type="time" value={start} onChange={event => { setStart(event.currentTarget.value); setError(''); }} /></label>
          <label>Sluttid<input type="time" value={end} onChange={event => { setEnd(event.currentTarget.value); setError(''); }} /></label>
        </div>
        <p className="schema-create-vacancy-time-hint">En sluttid före starttiden gäller nästa dygn.</p>
        {absenceInfo && <div className="care-staffing-absence-summary">
          <span>Frånvarande: {onOpenAbsentPerson
            ? <button type="button" className="schema-person-detail-link" onClick={() => onOpenAbsentPerson(absenceInfo.personId)}>{absenceInfo.personName}</button>
            : absenceInfo.personName}</span>
          <span>Frånvaroorsak: <strong>{absenceInfo.reason ?? 'Ej angiven'}</strong></span>
        </div>}
      </DetailSection>
      <DetailSection title="Aktiviteter" icon="fa-list-check">
        <div className="schema-create-vacancy-activities-heading"><button type="button" className="btn-secondary" onClick={() => {
          setActivities(current => [...current, { id: nextActivityId.current++, kind: 'outdoors', start, end }]);
          setError('');
        }}><i className="fa-solid fa-plus" aria-hidden="true" /> Lägg till aktivitet</button></div>
        <div className="schema-create-vacancy-activities">
          {activities.map((activity, index) => <div key={activity.id} className="schema-create-vacancy-activity">
            <label>Aktivitet {index + 1}<select value={activity.kind} onChange={event => {
              const kind = event.currentTarget.value as ActivityKind;
              updateActivity(activity.id, { kind });
            }}>{(Object.keys(CARE_ACTIVITY_TYPES) as ActivityKind[]).map(kind => <option key={kind} value={kind}>{CARE_ACTIVITY_TYPES[kind].label}</option>)}</select></label>
            <label>Från<input type="time" value={activity.start} onChange={event => updateActivity(activity.id, { start: event.currentTarget.value })} /></label>
            <label>Till<input type="time" value={activity.end} onChange={event => updateActivity(activity.id, { end: event.currentTarget.value })} /></label>
            <button type="button" className="schema-create-vacancy-remove-activity" onClick={() => setActivities(current => current.filter(item => item.id !== activity.id))} aria-label={`Ta bort aktivitet ${index + 1}`} title="Ta bort aktivitet"><i className="fa-solid fa-trash" /></button>
          </div>)}
        </div>
      </DetailSection>
      {error && <p className="schema-create-vacancy-error" role="alert">{error}</p>}
      {!creating && changed && !validDraft && <p className="care-staffing-unsaved" role="status">Ange giltiga tider för att spara ändringen automatiskt.</p>}
      {!footerActions && creating && <div className="schema-dialog-actions"><button type="submit" className="btn-primary">Skapa resursbehov</button><button type="button" className="btn-secondary" onClick={onCancel}>Avbryt</button></div>}
    </form> : <>
      <DetailSection title="Bemanningsuppgifter" icon="fa-calendar-day"><dl className="schema-detail-facts">
        <DetailFact label="Enhet">{unitName}</DetailFact>
        <DetailFact label="Roll">{role}</DetailFact>
        <DetailFact label="Startdatum">{fmtDay(parseDate(dateStr))}</DetailFact>
        <DetailFact label="Starttid">{start}</DetailFact>
        <DetailFact label="Sluttid">{end}{timeMinutes(end) <= timeMinutes(start) ? ' nästa dygn' : ''}</DetailFact>
        {absenceInfo && <>
          <DetailFact label="Frånvarande medarbetare">{onOpenAbsentPerson
            ? <button type="button" className="schema-person-detail-link" onClick={() => onOpenAbsentPerson(absenceInfo.personId)}>{absenceInfo.personName}</button>
            : absenceInfo.personName}</DetailFact>
          <DetailFact label="Frånvaroorsak">{absenceInfo.reason ?? 'Ej angiven'}</DetailFact>
        </>}
      </dl></DetailSection>
      {!hideActivities && <DetailSection title="Aktiviteter" icon="fa-list-check"><dl className="schema-detail-facts">
        {activities.length ? activities.map(activity => <DetailFact key={activity.id} label={CARE_ACTIVITY_TYPES[activity.kind].label}>
          {activity.start}–{activity.end}
        </DetailFact>)
          : <DetailFact label="Aktiviteter">Inga aktiviteter registrerade</DetailFact>}
      </dl></DetailSection>}
    </>}
  </div>;
}

function NewCareVacancyDialog({ units, defaultUnitId, onSave, onCancel, canManage, canStaff }: {
  units: CareUnit[];
  defaultUnitId: string;
  onSave: (vacancy: NewCareVacancyInput, draftActivities: CaseActivity[], afterCreateAction?: ResourceNeedActionId) => void;
  onCancel: () => void;
  canManage: boolean;
  canStaff: boolean;
}) {
  const [draftActivities, setDraftActivities] = useState<CaseActivity[]>([]);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  return <CaseActivityModal
    isOpen
    feedbackType="create-vacancy"
    onClose={onCancel}
    contextKey={defaultUnitId}
    icon="fa-user-plus"
    kicker="Resursbehov"
    title="Nytt resursbehov"
    description="Ange arbetsplats, roll, tid och aktiviteter."
    status={{ label: 'Utkast', tone: 'neutral' }}
    activities={draftActivities}
    includeDefaultActivities={false}
    composerRef={composerRef}
    onPostMessage={activity => setDraftActivities(current => [...current, { ...activity, id: Date.now() + Math.floor(Math.random() * 1000) }])}
    details={<CareStaffingDetails units={units} defaultUnitId={defaultUnitId}
      formId="care-create-vacancy-form" footerActions onSave={(vacancy, action) => onSave(vacancy, draftActivities, action)} onCancel={onCancel} />}
    actions={<div className="case-activity-action-buttons">
      <button type="button" className="btn-secondary" onClick={onCancel}>Avbryt</button>
      <button type="button" className="btn-secondary" onClick={() => composerRef.current?.focus()}><i className="fa-solid fa-comment" /> Kommentera</button>
      {canStaff && <button type="submit" form="care-create-vacancy-form" value="find-substitute" className="btn-secondary" title="Skapa resursbehov och hitta ersättare"><i className="fa-solid fa-user-magnifying-glass" /> Hitta ersättare</button>}
      {canStaff && <button type="submit" form="care-create-vacancy-form" value="assign" className="btn-secondary" title="Skapa resursbehov och välj vikarie"><i className="fa-solid fa-user-check" /> Tillsätt</button>}
      {(canManage || canStaff) && <button type="submit" form="care-create-vacancy-form" value="order" className="btn-secondary" title="Skapa resursbehov och beställ bemanning"><i className="fa-solid fa-people-arrows-left-right" /> Beställ</button>}
      <button type="submit" form="care-create-vacancy-form" className="btn-primary"><i className="fa-solid fa-plus" /> Skapa resursbehov</button>
    </div>}
  />;
}
// ─── Pass and person detail cards ────────────────────────────────────────────

const SHIFT_LABELS: Record<ShiftType, string> = {
  morning: 'Morgonpass', day: 'Dagpass', evening: 'Kvällspass', night: 'Nattpass',
};

function DetailSection({ title, icon, children }: { title: string; icon: string; children: React.ReactNode }) {
  return <section className="schema-detail-section">
    <h3 className="schema-detail-section-title"><i className={`fa-solid ${icon}`} aria-hidden="true" />{title}</h3>
    {children}
  </section>;
}

function DetailFact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

function PassDetailCard({ state, onSaveTime, resourceNeed, resourceNeedOrder, assignedPerson, assignmentFailure, onOpenSubstitute, organisation = 'clinic', careStaffing }: {
  state: DetailState;
  onSaveTime: (start: string, end: string) => void;
  resourceNeed?: ResourceNeed;
  resourceNeedOrder?: ResourceOrder;
  assignedPerson?: { name: string; role: string; substituteId?: string };
  assignmentFailure?: string;
  onOpenSubstitute?: (substituteId: string) => void;
  organisation?: OrganisationScenario;
  careStaffing?: NewCareVacancyInput;
}) {
  const [start, setStart] = useState(state.shift.start);
  const [end, setEnd] = useState(state.shift.end);
  useEffect(() => { setStart(state.shift.start); setEnd(state.shift.end); }, [state.shift.start, state.shift.end]);
  const passInfo = getShiftPassInfo(state.empId, state.dateStr, organisation);
  const timeChanged = start !== state.shift.start || end !== state.shift.end;

  return (
    <div className="order-detail-card pass-detail-card">
      {careStaffing && <CareStaffingDetails key={`${state.empId}|${state.dateStr}|${state.shift.start}|${state.shift.end}`}
        initial={careStaffing} units={[]} defaultUnitId={careStaffing.unitId} hideActivities />}
      <DetailSection title="Passuppgifter" icon="fa-calendar-day"><dl className="schema-detail-facts">
        {!careStaffing && <DetailFact label="Arbetstid"><div className="order-detail-time-editor"><label>Starttid<input type="time" value={start} onChange={event => setStart(event.currentTarget.value)} /></label><span>–</span><label>Sluttid<input type="time" value={end} onChange={event => setEnd(event.currentTarget.value)} /></label>{timeChanged && <button type="button" className="btn-secondary" onClick={() => onSaveTime(start, end)}>Spara tid</button>}</div></DetailFact>}
        {!isSchoolScenario(organisation) && <DetailFact label="Passtyp">{SHIFT_LABELS[state.shift.type]}{passInfo ? ` · ${passInfo}` : ''}</DetailFact>}
        {assignmentFailure && <DetailFact label="Bemanningshinder">{assignmentFailure}</DetailFact>}
        {resourceNeed && <DetailFact label="Kopplat resursbehov">{resourceNeed.createdBy}{resourceNeed.reason ? ` · ${resourceNeed.reason}` : ''}</DetailFact>}
        {resourceNeedOrder && <DetailFact label="Beställning">{resourceNeedOrder.status} · Hanteras av {resourceNeedOrder.handledBy}</DetailFact>}
        {assignedPerson && <DetailFact label="Tillsatt med">
          {assignedPerson.substituteId && onOpenSubstitute
            ? <button type="button" className="schema-assigned-substitute-link" aria-haspopup="dialog" title={`Visa kandidatdetaljer för ${assignedPerson.name}`} onClick={() => onOpenSubstitute(assignedPerson.substituteId!)}>{assignedPerson.name}</button>
            : assignedPerson.name}
          {' · '}{assignedPerson.role}
        </DetailFact>}
      </dl></DetailSection>
    </div>
  );
}

function PersonDetailCard({ employee, competencies }: {
  employee: ScheduleEmployee;
  competencies: string[];
}) {
  return (
    <div className="order-detail-card person-detail-card">
      <DetailSection title="Medarbetarprofil" icon="fa-id-card"><dl className="schema-detail-facts">
        <DetailFact label="Organisation">{employee.organisation}</DetailFact>
        <DetailFact label="Anställningsgrupp">{employee.fmgGroup}</DetailFact>
        <DetailFact label="Kompetenser"><div className="person-detail-competencies">{competencies.map(competency => <span key={competency}>{competency}</span>)}</div></DetailFact>
      </dl></DetailSection>
    </div>
  );
}

function SubstituteDetailCard({ substitute, details, dateStr, dateOptions, availability, booking, absenceReason, compensationPreference, preschoolMode = false, onSelectDate, onSaveAvailability, onChangeCompensationPreference }: {
  substitute: SubstituteCandidate;
  details?: SubstituteDetails;
  dateStr: string;
  dateOptions: string[];
  availability: SubAvailability | null;
  booking?: SubBookedShift;
  absenceReason?: AbsenceReason;
  compensationPreference: CompensationPreference;
  preschoolMode?: boolean;
  onSelectDate: (dateStr: string) => void;
  onSaveAvailability: (availability: SubAvailability) => void;
  onChangeCompensationPreference: (value: CompensationPreference) => void;
}) {
  const formatTime = (hours: number, minutes: number) => `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  const competencies = details?.competencies ?? substitute.competencies ?? [];
  const screeningFlags = preschoolMode ? getCandidateScreeningFlags(substitute.id) : undefined;
  const [start, setStart] = useState(availability ? formatTime(availability.startH, availability.startM) : '08:00');
  const [end, setEnd] = useState(availability ? formatTime(availability.endH, availability.endM) : '17:00');
  useEffect(() => {
    setStart(availability ? formatTime(availability.startH, availability.startM) : '08:00');
    setEnd(availability ? formatTime(availability.endH, availability.endM) : '17:00');
  }, [availability, dateStr]);
  const canEdit = dateStr >= TODAY_STR && !booking && !absenceReason;
  const saveAvailability = () => {
    const [startH, startM] = start.split(':').map(Number);
    const [endH, endM] = end.split(':').map(Number);
    if ([startH, startM, endH, endM].some(Number.isNaN)) return;
    onSaveAvailability({ startH, startM, endH, endM });
  };

  return (
    <div className="order-detail-card person-detail-card substitute-detail-card">
      <DetailSection title={preschoolMode ? 'Kandidatprofil' : 'Vikarieprofil'} icon="fa-user-nurse"><dl className="schema-detail-facts">
        {details && <DetailFact label="Kontakt"><a href={`tel:${details.phone.replace(/\s/g, '')}`}>{details.phone}</a><br /><a href={`mailto:${details.email}`}>{details.email}</a></DetailFact>}
        {isHourlyCandidate(substitute) && <DetailFact label="LAS-timmar">{candidateLasHours(substitute.id)} av {LAS_MAX_HOURS} prototypstimmar</DetailFact>}
        {isPermanentCandidate(substitute) && <DetailFact label="ATL-timmar">{candidateAtlHours(substitute.id, details)} av {ATL_MAX_HOURS} timmar</DetailFact>}
        {competencies.length > 0 && <DetailFact label="Kompetenser"><div className="person-detail-competencies">{competencies.map(competency => <span key={competency}>{competency}</span>)}</div></DetailFact>}
        <DetailFact label="Önskad ersättning"><fieldset className="candidate-compensation-choice" aria-label="Önskad ersättning">
          <label><input type="radio" name={`compensation-${substitute.id}`} value="tid" checked={compensationPreference === 'tid'} onChange={() => onChangeCompensationPreference('tid')} /> Tid</label>
          <label><input type="radio" name={`compensation-${substitute.id}`} value="pengar" checked={compensationPreference === 'pengar'} onChange={() => onChangeCompensationPreference('pengar')} /> Pengar</label>
        </fieldset></DetailFact>
        {screeningFlags && <>
          <DetailFact label="Kontinuitet">{screeningFlags.continuity ? 'Arbetat på enheten senaste halvåret' : 'Ingen kontinuitet registrerad'}</DetailFact>
          <DetailFact label="Belastningsregister">{screeningFlags.clearance ? 'Utdrag finns' : 'Utdrag saknas'}</DetailFact>
          <DetailFact label="Inskolning">{screeningFlags.onboarded ? 'Inskolad' : 'Inte inskolad'}</DetailFact>
        </>}
      </dl></DetailSection>
      <DetailSection title="Valt datum" icon="fa-calendar-check"><dl className="schema-detail-facts">
        <DetailFact label="Datum"><select value={dateStr} onChange={event => onSelectDate(event.currentTarget.value)}>{dateOptions.map(option => <option key={option} value={option}>{fmtDay(parseDate(option))}</option>)}</select></DetailFact>
        {booking && <DetailFact label="Bokning">Bokad {booking.start}–{booking.end}</DetailFact>}
        {absenceReason && <DetailFact label="Frånvaro">{absenceReason}</DetailFact>}
        {!booking && !absenceReason && <DetailFact label="Tillgänglighet">{availability ? `${formatTime(availability.startH, availability.startM)}–${formatTime(availability.endH, availability.endM)}` : 'Ingen tillgänglig tid registrerad'}</DetailFact>}
        <DetailFact label="Ändra tillgänglighet"><div className="order-detail-time-editor"><label>Från<input type="time" value={start} disabled={!canEdit} onChange={event => setStart(event.currentTarget.value)} /></label><span>–</span><label>Till<input type="time" value={end} disabled={!canEdit} onChange={event => setEnd(event.currentTarget.value)} /></label>{canEdit && <button type="button" className="btn-secondary" onClick={saveAvailability}>Spara</button>}</div></DetailFact>
      </dl></DetailSection>
    </div>
  );
}

function getOrderContextActions(order: ResourceOrder): OrderContextAction[] {
  if (order.status === 'Avbruten' || order.status === 'Tillsatt') return [];
  const actions: OrderContextAction[] = [];
  if (order.status === 'Beställd') {
    actions.push({ id: 'start-processing', text: 'Påbörja behandling', icon: 'user-gear' });
  }
  if (order.status === 'Beställd' || order.status === 'Under behandling') {
    actions.push({ id: 'send-order', text: 'Skicka förfrågan', icon: 'paper-plane' });
  }
  order.invitedSubstitutes
    .filter(invite => invite.response === 'Tillgänglig')
    .forEach(invite => actions.push({
      id: 'approve-response',
      text: `Godkänn svar från ${invite.name}`,
      icon: 'circle-check',
      substituteId: invite.substituteId,
    }));
  actions.push({ id: 'cancel-order', text: 'Avbryt beställning', icon: 'ban', beginGroup: true });
  return actions;
}

function getKanbanOrderActions(order: ResourceOrder): KanbanOrderContextAction[] {
  const actions: KanbanOrderContextAction[] = [...getOrderContextActions(order)];
  if (order.status === 'Förfrågan skickad') actions.push({ id: 'register-responses', text: 'Registrera svar', icon: 'clipboard-check' });
  if (order.status === 'Besvarad') actions.push({ id: 'choose-substitute', text: 'Hitta ersättare', icon: 'user-magnifying-glass' });
  if (order.status !== 'Tillsatt' && order.handledBy !== 'Maja Andersson') actions.push({ id: 'take-back', text: 'Ta tillbaka', icon: 'reply', beginGroup: true });
  return actions;
}

function OrderSubstituteDialog({ order, candidates = SUBSTITUTE_CANDIDATES, onConfirm, onCancel }: {
  order: ResourceOrder | null;
  candidates?: SubstituteCandidate[];
  onConfirm: (substitute: SubstituteCandidate) => void;
  onCancel: () => void;
}) {
  const [selectedId, setSelectedId] = useState('');
  useEffect(() => { setSelectedId(''); }, [order?.id]);
  if (!order) return null;
  const substitute = candidates.find(item => item.id === selectedId);
  return (
    <Popup visible={true} onHiding={onCancel} title="Välj vikarie" width={430} height="auto" showCloseButton={true} dragEnabled={false} wrapperAttr={{ 'data-feedback-dialog-type': 'choose-substitute' }}>
      <div className="schema-dialog-content">
        <p className="schema-dialog-desc"><strong>{order.personName}</strong><br />{order.dateStr} · {order.shift.start}–{order.shift.end}</p>
        <SelectBox dataSource={candidates} displayExpr="name" valueExpr="id" value={selectedId} onValueChanged={event => setSelectedId(event.value ?? '')} placeholder="Välj vikarie" width="100%" stylingMode="outlined" />
        {substitute && <p className="schema-order-substitute-preview">{substitute.role} · matchas mot passets tider och kompetenskrav.</p>}
        <div className="schema-dialog-actions"><button className="btn-primary" disabled={!substitute} onClick={() => substitute && onConfirm(substitute)}>Välj vikarie</button><button className="btn-secondary" onClick={onCancel}>Avbryt</button></div>
      </div>
    </Popup>
  );
}

function ResourceOrdersList({ orders, unreadMessageEntities, messageEntities, selectedOrderId, selectedPersonId, relatedOrderIds, onSelectOrder, onSelectPerson, onClose, onAction, onOpenDetails, onChooseSubstitute, onShowSubstitutes, onOpenSubstitute, candidateButtonLabel = 'Visa vikarier', careMode = false }: {
  orders: ResourceOrder[];
  unreadMessageEntities: Set<string>;
  messageEntities: Set<string>;
  selectedOrderId: string | null;
  selectedPersonId: string | null;
  relatedOrderIds: string[];
  onSelectOrder: (order: ResourceOrder) => void;
  onSelectPerson: (order: ResourceOrder) => void;
  onClose: () => void;
  onAction: (orderId: string, action: OrderContextAction) => void;
  onOpenDetails?: (order: ResourceOrder) => void;
  onChooseSubstitute?: (order: ResourceOrder) => void;
  onShowSubstitutes?: () => void;
  onOpenSubstitute?: (substituteId: string, dateStr: string) => void;
  candidateButtonLabel?: string;
  careMode?: boolean;
}) {
  const [expandedOrderIds, setExpandedOrderIds] = useState<string[]>([]);
  const [contextOrderId, setContextOrderId] = useState<string | null>(null);
  const [contextActions, setContextActions] = useState<OrderContextAction[]>([]);

  const toggleOrder = useCallback((orderId: string) => {
    setExpandedOrderIds(previous => previous.includes(orderId)
      ? previous.filter(id => id !== orderId)
      : [...previous, orderId]);
  }, []);

  return (
    <div className="schema-orders-list" aria-live="polite">
      <div className="schema-orders-list-header">
        <div>
          <h2>{careMode ? 'Beställningsöversikt' : 'Bemanning'}</h2>
          <p>Resursbeställningar som hanteras av annan enhet.</p>
        </div>
        <div className="schema-orders-header-actions">
          {onShowSubstitutes && <button className="btn-secondary schema-vikarie-open-btn" onClick={onShowSubstitutes}><i className="fa-solid fa-user-group" /> {candidateButtonLabel}</button>}
          <span className="schema-orders-count">{orders.length}</span>
          <button className="schema-orders-close" onClick={onClose} aria-label="Stäng beställningar"><i className="fa-solid fa-xmark" /></button>
        </div>
      </div>
      {orders.length === 0 ? (
        <div className="schema-orders-empty">
          <i className="fa-solid fa-cart-shopping" />
          <span>Inga beställningar att visa.</span>
        </div>
      ) : (
        <table className="schema-orders-table">
          <colgroup>
            <col style={{ width: '15%' }} />
            <col style={{ width: '25%' }} />
            <col style={{ width: '14%' }} />
            <col style={{ width: '13%' }} />
            <col style={{ width: '17%' }} />
            <col style={{ width: '16%' }} />
          </colgroup>
          <thead>
            <tr>
              <th>Resurs</th>
              <th>Medarbetare</th>
              <th>Datum</th>
              <th>Pass</th>
              <th>Status</th>
              <th>Handläggare</th>
            </tr>
          </thead>
          <tbody>
            {orders.map(order => {
              const isExpanded = expandedOrderIds.includes(order.id);
              return (
                <React.Fragment key={order.id}>
                  <tr
                    className={`schema-order-row${selectedOrderId === order.id ? ' schema-order-row-selected' : relatedOrderIds.includes(order.id) ? ' schema-order-row-related' : ''}`}
                    onClick={event => {
                      if ((event.target as HTMLElement).closest('.schema-order-person-cell, button, a')) return;
                      onSelectOrder(order);
                    }}
                    onDoubleClick={() => onOpenDetails?.(order)}
                    onContextMenu={() => {
                      onSelectOrder(order);
                      setContextOrderId(order.id);
                      setContextActions(getOrderContextActions(order));
                    }}
                  >
                <td>
                  <button className="schema-order-expand" onClick={() => toggleOrder(order.id)} aria-label={isExpanded ? 'Fäll ihop beställning' : 'Fäll ut beställning'}>
                    <i className={`fa-solid fa-chevron-${isExpanded ? 'down' : 'right'}`} />
                  </button>
                  <i className="fa-solid fa-cart-shopping" /> {order.resourceType === 'vikarie' ? 'Vikarie' : 'Extrapass'}
                </td>
                <td className={`schema-order-person-cell${selectedPersonId === order.personId ? ' schema-order-person-selected' : ''}${selectedPersonId !== order.personId && relatedOrderIds.includes(order.id) ? ' schema-order-person-related' : ''}`}><button type="button" className="schema-order-person-select" onClick={event => { event.stopPropagation(); onSelectPerson(order); }}><strong>{order.personName}</strong><span>{order.role}</span></button></td>
                <td>{order.dateStr}</td>
                <td>{order.shift.start}–{order.shift.end}</td>
                <td className="schema-order-status-cell">
                  <span className="schema-order-status">{order.status}</span>
                  {order.acceptedSubstituteId && <small className="schema-order-assigned-substitute">Vikarie: <SubstituteDetailLink name={SUBSTITUTE_CANDIDATES.find(candidate => candidate.id === order.acceptedSubstituteId)?.name ?? 'Vikarie bokad'} substituteId={order.acceptedSubstituteId} dateStr={order.dateStr} onOpen={onOpenSubstitute} /></small>}
                </td>
                <td className="schema-order-message-cell"><MessageIndicator hasMessages={messageEntities.has(`order:${order.id}`)} unread={unreadMessageEntities.has(`order:${order.id}`)} className="schema-new-message-indicator-order" /><div className="schema-context-action-cell"><span>{order.handledBy}</span><ContextKebabButton className="schema-context-kebab-inline" targetSelector=".schema-order-row" label={`Fler åtgärder för beställning ${order.personName}`} /></div></td>
              </tr>
              {isExpanded && (
                <tr className="schema-order-details-row">
                  <td colSpan={6}>
                    <div className="schema-order-details">
                      <div className="schema-order-meta">
                        <span><strong>Beställd av:</strong> {order.orderedBy}</span>
                        <span><strong>Handläggare:</strong> {order.handledBy}</span>
                      </div>
                      <h3>Förfrågningar till vikarier</h3>
                      {order.invitedSubstitutes.length === 0 ? (
                        <p className="schema-order-no-responses">Ingen förfrågan är skickad ännu.</p>
                      ) : (
                        <div className="schema-order-invites">
                          {order.invitedSubstitutes.map(invite => (
                            <div key={invite.substituteId} className="schema-order-invite">
                              <div className="schema-order-invite-person">
                                <strong>{order.acceptedSubstituteId === invite.substituteId
                                  ? <SubstituteDetailLink name={invite.name} substituteId={invite.substituteId} dateStr={order.dateStr} onOpen={onOpenSubstitute} />
                                  : invite.name}</strong>
                                <span>{invite.role}</span>
                              </div>
                              <div className="schema-order-invite-response">
                                <span className={`schema-order-response schema-order-response-${invite.response === 'Tillgänglig' ? 'available' : invite.response === 'Kan inte' ? 'unavailable' : 'pending'}`}>
                                  {invite.response}
                                </span>
                                {invite.responseText && <span className="schema-order-response-text">{invite.responseText}</span>}
                              </div>
                              {invite.response === 'Tillgänglig' && order.status !== 'Tillsatt' && order.status !== 'Avbruten' && (
                                <button className="btn-primary schema-order-approve-btn" onClick={() => onAction(order.id, { id: 'approve-response', text: `Godkänn svar från ${invite.name}`, icon: 'circle-check', substituteId: invite.substituteId })}>
                                  <i className="fa-solid fa-circle-check" /> Godkänn svar
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {order.status !== 'Tillsatt' && order.status !== 'Avbruten' && onChooseSubstitute && <button className="btn-secondary schema-order-choose-btn" onClick={() => onChooseSubstitute(order)}><i className="fa-solid fa-user-plus" /> Välj vikarie</button>}
                    </div>
                  </td>
                </tr>
              )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      <ContextMenu
        target=".schema-order-row"
        showEvent="contextmenu"
        dataSource={contextActions}
        onItemClick={event => {
          if (contextOrderId && event.itemData) onAction(contextOrderId, event.itemData as OrderContextAction);
        }}
      />
    </div>
  );
}

const RESOURCE_ORDER_BOARD_COLUMNS: Array<{
  id: 'needs' | 'ordered' | 'processing' | 'requested' | 'responded' | 'booked';
  label: string;
  icon: string;
  status?: ResourceOrderStatus;
}> = [
  { id: 'needs', label: 'Resursbehov', icon: 'fa-user-clock' },
  { id: 'ordered', label: 'Beställningar', icon: 'fa-cart-shopping', status: 'Beställd' },
  { id: 'processing', label: 'Påbörjat', icon: 'fa-user-gear', status: 'Under behandling' },
  { id: 'requested', label: 'Förfrågan skickad', icon: 'fa-paper-plane', status: 'Förfrågan skickad' },
  { id: 'responded', label: 'Besvarad', icon: 'fa-comment-dots', status: 'Besvarad' },
  { id: 'booked', label: 'Tillsatt', icon: 'fa-circle-check', status: 'Tillsatt' },
];

function ResourceOrdersKanban({ needs, orders, unreadMessageEntities, messageEntities, orgOptions, activityKinds, hospitalMode = false, careMode = false, carePermissions, selectedRoleId, getActivitiesForPerson, isAcuteNeed, onClose, onAction, onNeedAction, onOpenNeed, onOpenOrder, onChooseSubstitute, onShowSubstitutes, onOpenSubstitute, candidateButtonLabel = 'Visa vikarier', onMoveNeed, onMoveOrder, onReturnOrderToNeed, onRegisterResponses, onTakeBackOrder, onOpenSeries, onCreateVacancy }: {
  needs: ResourceNeed[];
  orders: ResourceOrder[];
  unreadMessageEntities: Set<string>;
  messageEntities: Set<string>;
  orgOptions: ResourceBoardOrgOption[];
  activityKinds: ActivityKind[];
  hospitalMode?: boolean;
  careMode?: boolean;
  carePermissions?: { assess: boolean; manage: boolean; staff: boolean };
  selectedRoleId: string;
  getActivitiesForPerson: (personId: string, dateStr: string) => ScheduleActivity[];
  isAcuteNeed: (need: ResourceNeed) => boolean;
  onClose: () => void;
  onAction: (orderId: string, action: OrderContextAction) => void;
  onNeedAction: (needId: string, action: ResourceNeedAction) => void;
  onOpenNeed: (need: ResourceNeed) => void;
  onOpenOrder: (order: ResourceOrder) => void;
  onChooseSubstitute: (order: ResourceOrder) => void;
  onShowSubstitutes?: () => void;
  onOpenSubstitute?: (substituteId: string, dateStr: string) => void;
  candidateButtonLabel?: string;
  onMoveNeed: (needId: string, status: ResourceOrderStatus) => void;
  onMoveOrder: (orderId: string, status: ResourceOrderStatus) => void;
  onReturnOrderToNeed: (orderId: string) => void;
  onRegisterResponses: (orderId: string) => void;
  onTakeBackOrder: (orderId: string) => void;
  onOpenSeries?: (needIds: string[]) => void;
  onCreateVacancy?: (unitId?: string) => void;
}) {
  const [needsHidden, setNeedsHidden] = useState(false);
  const [bookedHidden, setBookedHidden] = useState(false);
  const [selectingNeeds, setSelectingNeeds] = useState(false);
  const [selectedNeedIds, setSelectedNeedIds] = useState<string[]>([]);
  const [kanbanContextTarget, setKanbanContextTarget] = useState<{ kind: 'need'; id: string } | { kind: 'order'; id: string } | null>(null);
  const [kanbanContextActions, setKanbanContextActions] = useState<Array<KanbanOrderContextAction | ResourceNeedAction>>([]);
  const [selectedOrgId, setSelectedOrgId] = useState('all');
  const [selectedActivities, setSelectedActivities] = useState<ActivityKind[]>([]);
  const [urgencyFilter, setUrgencyFilter] = useState<'acute' | 'nonacute' | 'all'>('all');
  const [timeWindowFilter, setTimeWindowFilter] = useState<ResourceNeedTimeWindow>('all');
  const allowedOrgLevels = useMemo<ResourceBoardOrgLevel[]>(() => selectedRoleId === 'admin'
    ? ['education', 'rectorate', 'preschool', 'team', 'department', 'organisation']
    : selectedRoleId === 'chef'
      ? ['rectorate', 'preschool', 'team', 'department', 'organisation']
      : ['preschool', 'team', 'department'], [selectedRoleId]);
  const visibleOrgOptions = useMemo(() => orgOptions.filter(option => allowedOrgLevels.includes(option.level)), [allowedOrgLevels, orgOptions]);
  useEffect(() => {
    if (selectedOrgId !== 'all' && !visibleOrgOptions.some(option => option.id === selectedOrgId)) setSelectedOrgId('all');
  }, [selectedOrgId, visibleOrgOptions]);
  useEffect(() => {
    setSelectedActivities(current => current.filter(kind => activityKinds.includes(kind)));
  }, [activityKinds]);
  const selectedOrg = visibleOrgOptions.find(option => option.id === selectedOrgId);
  const matchesNeedUrgency = (need: ResourceNeed) => urgencyFilter === 'all'
    || (urgencyFilter === 'acute' ? isAcuteNeed(need) : !isAcuteNeed(need));
  const matchesBoardFilters = (item: { personId: string; unitId?: string; dateStr: string; activities?: ScheduleActivity[] }, organisation?: ResourceBoardOrgOption) => {
    const { personId, dateStr } = item;
    if (!matchesResourceNeedTimeWindow(dateStr, timeWindowFilter)) return false;
    if (organisation && !organisationIncludesItem(organisation, item)) return false;
    if (selectedActivities.length > 0 && !(item.activities ?? getActivitiesForPerson(personId, dateStr)).some(activity => selectedActivities.includes(activity.kind))) return false;
    return true;
  };
  const boardItemsFor = (organisation?: ResourceBoardOrgOption) => {
    const activeOrders = orders.filter(order => {
      const linkedNeed = order.id.startsWith('resource-order-') ? needs.find(need => need.id === order.id.slice('resource-order-'.length)) : undefined;
      if (order.status === 'Avbruten' || !matchesBoardFilters({ ...order, unitId: careItemUnitId(order), activities: linkedNeed?.activities }, organisation)) return false;
      if (!order.id.startsWith('resource-order-')) return true;
      return !linkedNeed || matchesNeedUrgency(linkedNeed);
    });
    const activeOrderNeedIds = new Set(activeOrders
      .filter(order => order.id.startsWith('resource-order-'))
      .map(order => order.id.slice('resource-order-'.length)));
    const openNeeds = needs.filter(need => need.status === 'Öppet' && matchesNeedUrgency(need) && !activeOrderNeedIds.has(need.id) && matchesBoardFilters({ ...need, unitId: careItemUnitId(need) }, organisation));
    const directlyBookedNeeds = needs.filter(need => need.status === 'Tillsatt' && matchesNeedUrgency(need) && !activeOrderNeedIds.has(need.id) && matchesBoardFilters({ ...need, unitId: careItemUnitId(need) }, organisation));
    return { activeOrders, openNeeds, directlyBookedNeeds };
  };
  const { activeOrders, openNeeds, directlyBookedNeeds } = boardItemsFor(selectedOrg);
  const displayedOpenNeeds = careMode ? collapseCareNeedSeries(openNeeds) : openNeeds;
  const displayedBookedNeeds = careMode ? collapseCareNeedSeries(directlyBookedNeeds) : directlyBookedNeeds;
  const selectedOpenNeedIds = openNeeds.filter(need => selectedNeedIds.includes(need.id)).map(need => need.id);
  const boardCountFor = (organisation?: ResourceBoardOrgOption) => {
    const items = boardItemsFor(organisation);
    return items.activeOrders.length + (careMode ? collapseCareNeedSeries(items.openNeeds).length + collapseCareNeedSeries(items.directlyBookedNeeds).length
      : items.openNeeds.length + items.directlyBookedNeeds.length);
  };
  const boardCountSuffix = (organisation?: ResourceBoardOrgOption) => {
    if (!careMode) return '';
    const count = boardCountFor(organisation);
    return count > 0 ? ` (${count})` : '';
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>, columnId: typeof RESOURCE_ORDER_BOARD_COLUMNS[number]['id']) => {
    event.preventDefault();
    const payload = event.dataTransfer.getData('text/plain');
    if (carePermissions && (payload.startsWith('order:') ? !carePermissions.staff : !carePermissions.manage && !carePermissions.staff)) return;
    if (columnId === 'needs') {
      if (payload.startsWith('order:')) onReturnOrderToNeed(payload.slice(6));
      return;
    }
    const targetStatus = RESOURCE_ORDER_BOARD_COLUMNS.find(column => column.id === columnId)?.status;
    if (!targetStatus || targetStatus === 'Tillsatt') return;
    if (carePermissions && !carePermissions.staff && targetStatus !== 'Beställd') return;
    if (payload.startsWith('need:')) onMoveNeed(payload.slice(5), targetStatus);
    if (payload.startsWith('order:')) onMoveOrder(payload.slice(6), targetStatus);
  };

  const handleDragStart = (event: React.DragEvent<HTMLElement>, payload: string) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', payload);
  };

  const activitySummary = (personId: string, dateStr: string, compact = false, explicitActivities?: ScheduleActivity[]) => {
    const activities = (explicitActivities ?? getActivitiesForPerson(personId, dateStr))
      .filter(activity => selectedActivities.length === 0 || selectedActivities.includes(activity.kind));
    if (activities.length === 0) return null;
    const shortLabels: Record<ActivityKind, string> = careMode
      ? { pedagogical: 'Avstämning', outdoors: 'Insatser', meals: 'Uppföljning', rest: 'Dokumentation' }
      : hospitalMode
      ? { pedagogical: 'Rapport', outdoors: 'Patientrond', meals: 'Läkemedel', rest: 'Omvårdnad' }
      : { pedagogical: 'Pedagogisk', outdoors: 'Utevistelse', meals: 'Måltider', rest: 'Vila' };
    return <div className={`schema-kanban-activities${compact ? ' schema-kanban-activities-compact' : ''}`} aria-label="Aktiviteter">
      {activities.map(activity => <span key={activity.id} className={`schema-kanban-activity schema-kanban-activity-${activity.kind}`} title={`${activity.label} · ${activity.start}–${activity.end}`}>
        <i />{shortLabels[activity.kind]} {!compact && <time>{activity.start}–{activity.end}</time>}
      </span>)}
    </div>;
  };

  const renderNeedCard = (need: ResourceNeed, isBooked = false) => {
    const workplace = careMode ? careWorkplace(need.personId, need.unitId) : need.personName;
    const seriesMembers = careMode && need.seriesId ? needs.filter(item => item.seriesId === need.seriesId && item.status !== 'Borttaget') : [need];
    const seriesIds = seriesMembers.map(item => item.id);
    return (
    <article
      key={need.id}
      className={`schema-kanban-card schema-kanban-need${isBooked ? ' schema-kanban-order-booked' : ''}${selectedNeedIds.includes(need.id) ? ' schema-kanban-need-selected' : ''}`}
      draggable={!isBooked && seriesMembers.length === 1 && (!carePermissions || carePermissions.manage || carePermissions.staff)}
      onDragStart={isBooked ? undefined : event => handleDragStart(event, `need:${need.id}`)}
      onDoubleClick={() => onOpenNeed(need)}
      onContextMenu={event => {
        event.preventDefault();
        setKanbanContextTarget({ kind: 'need', id: need.id });
        setKanbanContextActions(filterCareNeedActions(getResourceNeedActions(need), carePermissions));
      }}
      title="Dra resursbehovet till Beställningar eller dubbelklicka för status och logg"
    >
      <div className={`schema-kanban-card-topline schema-kanban-need-topline${messageEntities.has(`need:${need.id}`) ? ' has-message' : ''}`}>
        {careMode && selectingNeeds && !isBooked && <input type="checkbox" className="schema-kanban-need-checkbox"
          aria-label={`Välj resursbehov för ${workplace}, ${need.dateStr} ${need.shift.start}–${need.shift.end}`}
          checked={seriesIds.every(id => selectedNeedIds.includes(id))}
          onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
          onChange={event => setSelectedNeedIds(current => event.target.checked ? Array.from(new Set([...current, ...seriesIds])) : current.filter(id => !seriesIds.includes(id)))} />}
        <strong className="schema-kanban-person" title={workplace}>{workplace}</strong>
        <span className="schema-kanban-card-badges">
          <span className={`schema-kanban-urgency${isAcuteNeed(need) ? ' is-acute' : ''}`}>{isAcuteNeed(need) ? 'Akut' : 'Ej akut'}</span>
          {isBooked && <span className="schema-kanban-status">Tillsatt</span>}
            <MessageIndicator hasMessages={seriesMembers.some(item => messageEntities.has(`need:${item.id}`))} unread={seriesMembers.some(item => unreadMessageEntities.has(`need:${item.id}`))} className="schema-new-message-indicator-card" />
            {filterCareNeedActions(getResourceNeedActions(need), carePermissions).length > 0 && <ContextKebabButton className="schema-context-kebab-inline schema-kanban-context-kebab" targetSelector=".schema-kanban-card" label={`Fler åtgärder för resursbehov ${workplace}`} />}
        </span>
      </div>
      <div className="schema-kanban-need-info">
        <span className="schema-kanban-subtitle" title={need.role}>{need.role}</span>
        {(!careMode || need.source === 'vakans') && activitySummary(need.personId, need.dateStr, true, need.activities)}
      </div>
      <div className="schema-kanban-meta schema-kanban-need-meta">
        <span>{need.dateStr} · {need.shift.start}–{need.shift.end}{seriesMembers.length > 1 && <small className="schema-need-series-badge" title="Flera pass i ett resursbehov"><i className="fa-solid fa-layer-group" /> {seriesMembers.length} pass</small>}</span>
        <span className="schema-kanban-need-owner" title={isBooked && need.assignedSubstituteName ? `Ersättare ${need.assignedSubstituteName}` : `Hanteras av ${need.handledBy}`}>
          <i className={`fa-solid ${isBooked && need.assignedSubstituteName ? 'fa-circle-check' : 'fa-user'}`} />{isBooked && need.assignedSubstituteName
            ? <SubstituteDetailLink name={need.assignedSubstituteName} substituteId={need.assignedSubstituteId} dateStr={need.dateStr} onOpen={onOpenSubstitute} />
            : need.handledBy}
        </span>
      </div>
    </article>
    );
  };

  const renderOrderCard = (order: ResourceOrder) => {
    const workplace = careMode ? careWorkplace(order.personId, order.unitId) : order.personName;
    const linkedNeed = order.id.startsWith('resource-order-');
    const linkedResourceNeed = linkedNeed ? needs.find(need => need.id === order.id.slice('resource-order-'.length)) : undefined;
    const yesCount = order.invitedSubstitutes.filter(invite => invite.response === 'Tillgänglig').length;
    const noCount = order.invitedSubstitutes.filter(invite => invite.response === 'Kan inte').length;
    const responseSummary = order.status === 'Besvarad' && <div className="schema-kanban-card-responses" role="group" aria-label={`${yesCount} ja-svar, ${noCount} nej-svar`}>
      <span className="schema-kanban-card-response-yes" aria-hidden="true">👍 {yesCount}</span>
      <span className="schema-kanban-card-response-no" aria-hidden="true">👎 {noCount}</span>
    </div>;
    return (
      <article
        key={order.id}
        className={`schema-kanban-card schema-kanban-order schema-kanban-order-compact schema-kanban-order-${order.status === 'Tillsatt' ? 'booked' : order.status === 'Besvarad' ? 'responded' : 'active'}`}
        draggable={order.status !== 'Tillsatt' && (!carePermissions || carePermissions.staff)}
        onDragStart={event => handleDragStart(event, `order:${order.id}`)}
        onDoubleClick={() => onOpenOrder(order)}
        onContextMenu={event => {
          event.preventDefault();
          setKanbanContextTarget({ kind: 'order', id: order.id });
          setKanbanContextActions(carePermissions && !carePermissions.staff ? [] : getKanbanOrderActions(order));
        }}
        title="Dubbelklicka för status och händelselogg"
      >
        <div className={`schema-kanban-card-topline schema-kanban-need-topline${messageEntities.has(`order:${order.id}`) ? ' has-message' : ''}`}>
          <strong className="schema-kanban-person" title={workplace}>{workplace}</strong>
          <span className="schema-kanban-card-badges">
            {linkedResourceNeed
              ? <span className={`schema-kanban-urgency${isAcuteNeed(linkedResourceNeed) ? ' is-acute' : ''}`}>{isAcuteNeed(linkedResourceNeed) ? 'Akut' : 'Ej akut'}</span>
              : <span className="schema-kanban-urgency">{order.resourceType === 'vikarie' ? 'Vikarie' : 'Extrapass'}</span>}
            <span className="schema-kanban-status">{order.status}</span>
            <MessageIndicator hasMessages={messageEntities.has(`order:${order.id}`)} unread={unreadMessageEntities.has(`order:${order.id}`)} className="schema-new-message-indicator-card" />
            {(!carePermissions || carePermissions.staff) && getKanbanOrderActions(order).length > 0 && <ContextKebabButton className="schema-context-kebab-inline schema-kanban-context-kebab" targetSelector=".schema-kanban-card" label={`Fler åtgärder för beställning ${workplace}`} />}
          </span>
        </div>
        <div className="schema-kanban-need-info">
          <span className="schema-kanban-subtitle" title={order.role}>{order.role}</span>
          {!careMode && activitySummary(order.personId, order.dateStr, true)}
        </div>
        {responseSummary}
        <div className="schema-kanban-meta schema-kanban-need-meta">
          <span>{order.dateStr} · {order.shift.start}–{order.shift.end}</span>
          <span className="schema-kanban-need-owner" title={order.acceptedSubstituteId ? 'Ersättare bokad' : `Hanteras av ${order.handledBy}`}>
            <i className={`fa-solid ${order.acceptedSubstituteId ? 'fa-circle-check' : 'fa-user'}`} />
            {order.acceptedSubstituteId
              ? <SubstituteDetailLink name={(careMode ? CARE_SUBSTITUTE_CANDIDATES : SUBSTITUTE_CANDIDATES).find(candidate => candidate.id === order.acceptedSubstituteId)?.name ?? 'Vikarie bokad'} substituteId={order.acceptedSubstituteId} dateStr={order.dateStr} onOpen={onOpenSubstitute} />
              : order.handledBy}
          </span>
        </div>
      </article>
    );
  };

  return (
    <section className={`schema-orders-list schema-orders-kanban${careMode ? ' care-orders-kanban' : ''}`} aria-live="polite">
      <div className="schema-orders-list-header">
        <div>
          <h2>{careMode ? 'Beställningsöversikt' : 'Bemanning'}</h2>
          <p>{careMode ? 'Följ resursbehov från registrering till beställning och tillsättning.' : 'Följ resursbehov från registrering till bokning. Dubbelklicka på ett kort för status och logg.'}</p>
        </div>
        <div className="schema-orders-header-actions">
          {onShowSubstitutes && <button className="btn-secondary schema-vikarie-open-btn" onClick={onShowSubstitutes}><i className="fa-solid fa-user-group" /> {candidateButtonLabel}</button>}
          <span className="schema-orders-count">{openNeeds.length + activeOrders.length + directlyBookedNeeds.length}</span>
          <button className="schema-orders-close" onClick={onClose} aria-label="Stäng beställningar"><i className="fa-solid fa-xmark" /></button>
        </div>
      </div>
      <div className="schema-kanban-filters">
        <label className="schema-kanban-org-filter">Organisation
          <select value={selectedOrgId} onChange={event => setSelectedOrgId(event.currentTarget.value)}>
            <option value="all">Alla organisationer{boardCountSuffix()}</option>
            {(['education', 'rectorate', 'preschool', 'team', 'department', 'organisation'] as ResourceBoardOrgLevel[]).map(level => {
              const levelOptions = visibleOrgOptions.filter(option => option.level === level);
              if (levelOptions.length === 0) return null;
              const levelLabels: Record<ResourceBoardOrgLevel, string> = {
                education: 'Förvaltning', rectorate: 'Rektorsområde', preschool: 'Förskola', team: 'Team', department: 'Avdelning', organisation: 'Organisation',
              };
              return <optgroup key={level} label={levelLabels[level]}>{levelOptions.map(option => <option key={option.id} value={option.id}>{option.label}{boardCountSuffix(option)}</option>)}</optgroup>;
            })}
          </select>
        </label>
        <label className="schema-kanban-urgency-filter">Akutstatus
          <select value={urgencyFilter} onChange={event => setUrgencyFilter(event.currentTarget.value as 'acute' | 'nonacute' | 'all')}>
            <option value="acute">Akut</option>
            <option value="nonacute">Ej akut</option>
            <option value="all">Alla</option>
          </select>
        </label>
        <ResourceNeedTimeWindowFilter value={timeWindowFilter} onChange={setTimeWindowFilter} />
        {activityKinds.length > 0 && <details className="schema-kanban-activity-filter">
          <summary>Aktiviteter{selectedActivities.length > 0 && <span>{selectedActivities.length}</span>}</summary>
          <div className="schema-kanban-activity-filter-options">
            {activityKinds.map(kind => (
              <label key={kind}><input type="checkbox" checked={selectedActivities.includes(kind)} onChange={event => {
                const checked = event.currentTarget.checked;
                setSelectedActivities(current => checked ? [...current, kind] : current.filter(item => item !== kind));
              }} />{(careMode ? CARE_ACTIVITY_TYPES : hospitalMode ? HOSPITAL_ACTIVITY_TYPES : PRESCHOOL_ACTIVITY_TYPES)[kind].label}</label>
            ))}
            {selectedActivities.length > 0 && <button type="button" onClick={() => setSelectedActivities([])}>Rensa</button>}
          </div>
        </details>}
        <span className="schema-kanban-filter-hint">Filter följer den valda rollen</span>
      </div>
      <div className={`schema-kanban-board${needsHidden ? ' schema-kanban-needs-hidden' : ''}${bookedHidden ? ' schema-kanban-booked-hidden' : ''}`}>
        {RESOURCE_ORDER_BOARD_COLUMNS.map(column => {
          const columnOrders = column.status ? activeOrders.filter(order => order.status === column.status) : [];
          const count = column.id === 'needs' ? displayedOpenNeeds.length : column.id === 'booked' ? columnOrders.length + displayedBookedNeeds.length : columnOrders.length;
          const respondedInvites = column.id === 'responded' ? columnOrders.flatMap(order => order.invitedSubstitutes) : [];
          const yesCount = respondedInvites.filter(invite => invite.response === 'Tillgänglig').length;
          const noCount = respondedInvites.filter(invite => invite.response === 'Kan inte').length;
          if (column.id === 'needs' && needsHidden) {
            return <button key={column.id} className="schema-kanban-collapsed-needs" onClick={() => setNeedsHidden(false)} title="Visa resursbehov"><i className="fa-solid fa-chevron-right" /><span>Resursbehov</span><b>{count}</b></button>;
          }
          if (column.id === 'booked' && bookedHidden) {
            return <button key={column.id} className="schema-kanban-collapsed-needs schema-kanban-collapsed-booked" onClick={() => setBookedHidden(false)} title="Visa tillsatta"><i className="fa-solid fa-chevron-left" /><span>Tillsatt</span><b>{count}</b></button>;
          }
          return (
            <div
              key={column.id}
              className={`schema-kanban-column schema-kanban-column-${column.id}`}
              onDragOver={event => { if (column.id !== 'booked') { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }}
              onDrop={event => handleDrop(event, column.id)}
            >
              <header className="schema-kanban-column-header">
                <div><i className={`fa-solid ${column.icon}`} /><h3>{column.id === 'needs' && careMode ? 'Resursbehov' : column.label}</h3><span>{count}</span>
                  {column.id === 'needs' && careMode && carePermissions?.assess && onCreateVacancy && <button type="button" className="schema-create-vacancy-button" onClick={() => onCreateVacancy(CARE_UNIT_BY_ID.has(selectedOrgId) ? selectedOrgId : undefined)} aria-label="Skapa resursbehov" title="Skapa resursbehov"><i className="fa-solid fa-plus" aria-hidden="true" /></button>}
                  {column.id === 'responded' && <div className="schema-kanban-response-counts" role="group" aria-label={`${yesCount} ja-svar, ${noCount} nej-svar`}>
                    <span aria-hidden="true">👍 {yesCount}</span><span aria-hidden="true">👎 {noCount}</span>
                  </div>}
                </div>
              {column.id === 'needs' && <button className="schema-kanban-collapse" onClick={() => setNeedsHidden(true)} aria-label="Dölj resursbehov"><i className="fa-solid fa-chevron-left" /></button>}
              {column.id === 'booked' && <button className="schema-kanban-collapse" onClick={() => setBookedHidden(true)} aria-label="Dölj tillsatta"><i className="fa-solid fa-chevron-right" /></button>}
              </header>
              <div className="schema-kanban-column-content">
                {column.id === 'needs' ? <>
                  {careMode && onOpenSeries && openNeeds.length > 1 && <div className="schema-kanban-need-selection">
                    <button type="button" className="schema-kanban-select-needs" aria-pressed={selectingNeeds}
                      onClick={() => { setSelectingNeeds(current => !current); setSelectedNeedIds([]); }}>
                      {selectingNeeds ? 'Avsluta val' : 'Välj flera resursbehov'}
                    </button>
                    {selectingNeeds && <span>{selectedOpenNeedIds.length} valda</span>}
                    {selectingNeeds && selectedOpenNeedIds.length > 1 && <button type="button" className="btn-secondary"
                      title={carePermissions?.staff ? 'Tillsätt samma vikarie på valda pass' : undefined}
                      onClick={() => onOpenSeries(selectedOpenNeedIds)}>{carePermissions?.staff ? 'Samma vikarie' : 'Skicka passserien'}</button>}
                  </div>}
                  {displayedOpenNeeds.map(need => renderNeedCard(need))}
                </> : <>
                  {columnOrders.map(renderOrderCard)}
                  {column.id === 'booked' && displayedBookedNeeds.map(need => renderNeedCard(need, true))}
                </>}
                {count === 0 && <div className="schema-kanban-empty">{column.id === 'needs' ? 'Inga nya resursbehov' : 'Inga beställningar'}</div>}
              </div>
            </div>
          );
        })}
      </div>
      <ContextMenu
        target=".schema-kanban-card"
        showEvent="contextmenu"
        dataSource={kanbanContextActions}
        itemRender={renderSchemaContextMenuItem}
        onItemClick={event => {
          if (!kanbanContextTarget || !event.itemData) return;
          if (kanbanContextTarget.kind === 'need') onNeedAction(kanbanContextTarget.id, event.itemData as ResourceNeedAction);
          else if (event.itemData.id === 'register-responses') onRegisterResponses(kanbanContextTarget.id);
          else if (event.itemData.id === 'choose-substitute') {
            const order = orders.find(item => item.id === kanbanContextTarget.id);
            if (order) onChooseSubstitute(order);
          } else if (event.itemData.id === 'take-back') onTakeBackOrder(kanbanContextTarget.id);
          else onAction(kanbanContextTarget.id, event.itemData as OrderContextAction);
        }}
      />
    </section>
  );
}

function OrderDetailCard({ order, candidates = SUBSTITUTE_CANDIDATES, onSaveTime, onOpenSubstitute, careMode = false, linkedNeed, units = [], canEdit = false, onSaveDetails, onConfirmAssignment, fallbackActivities = [], onDirtyChange, onOpenAbsentPerson }: {
  order: ResourceOrder;
  candidates?: SubstituteCandidate[];
  onSaveTime: (orderId: string, start: string, end: string) => void;
  onOpenSubstitute?: (substituteId: string, dateStr: string) => void;
  careMode?: boolean;
  linkedNeed?: ResourceNeed;
  units?: CareUnit[];
  canEdit?: boolean;
  onSaveDetails?: (value: NewCareVacancyInput) => void;
  onConfirmAssignment?: () => void;
  fallbackActivities?: ScheduleActivity[];
  onDirtyChange?: (dirty: boolean) => void;
  onOpenAbsentPerson?: (personId: string) => void;
}) {
  const [start, setStart] = useState(order.shift.start);
  const [end, setEnd] = useState(order.shift.end);
  useEffect(() => { setStart(order.shift.start); setEnd(order.shift.end); }, [order.shift.start, order.shift.end]);
  const timeChanged = start !== order.shift.start || end !== order.shift.end;

  return (
    <div className="order-detail-card">
      {careMode && <CareStaffingDetails key={linkedNeed?.id ?? order.id}
        initial={careStaffingInput(linkedNeed ?? order, fallbackActivities)} units={units} defaultUnitId={careItemUnitId(linkedNeed ?? order) ?? ''}
        canEdit={canEdit} onSave={onSaveDetails} onDirtyChange={onDirtyChange} assignmentNeedsReview={order.assignmentNeedsReview || linkedNeed?.assignmentNeedsReview}
        absenceInfo={linkedNeed && (linkedNeed.source === 'frånvaro' || linkedNeed.reason) ? { personId: linkedNeed.personId, personName: linkedNeed.personName, reason: linkedNeed.reason } : undefined}
        onOpenAbsentPerson={onOpenAbsentPerson}
        onConfirmAssignment={onConfirmAssignment} />}
      <DetailSection title="Beställningsinformation" icon="fa-people-arrows-left-right"><dl className="schema-detail-facts">
        {!careMode && <DetailFact label="Passets tid"><div className="order-detail-time-editor"><label>Starttid<input type="time" value={start} onChange={event => setStart(event.currentTarget.value)} /></label><span>–</span><label>Sluttid<input type="time" value={end} onChange={event => setEnd(event.currentTarget.value)} /></label>{timeChanged && <button type="button" className="btn-secondary" onClick={() => onSaveTime(order.id, start, end)}>Spara tid</button>}</div></DetailFact>}
        <DetailFact label="Initierat av">{order.orderedBy}</DetailFact>
        <DetailFact label="Ansvarig handläggare">{order.handledBy}</DetailFact>
        {order.acceptedSubstituteId && <DetailFact label="Tillsatt med"><SubstituteDetailLink name={candidates.find(candidate => candidate.id === order.acceptedSubstituteId)?.name ?? 'Vikarie bokad'} substituteId={order.acceptedSubstituteId} dateStr={order.dateStr} onOpen={onOpenSubstitute} /></DetailFact>}
      </dl></DetailSection>
    </div>
  );
}

function getResourceNeedActions(need: ResourceNeed): ResourceNeedAction[] {
  if (need.status === 'Borttaget') return [];
  const discussionActions: ResourceNeedAction[] = [
    { id: 'open', text: 'Öppna', icon: 'arrow-up-right-from-square' },
    { id: 'comment', text: 'Kommentera', icon: 'comment' },
    ...(need.seriesId ? [{ id: 'split-series' as const, text: 'Dela upp serien', icon: 'object-ungroup' }] : []),
  ];
  if (need.status === 'Tillsatt') return discussionActions;
  return [
    ...discussionActions,
    { id: 'find-substitute' as const, text: 'Hitta ersättare', icon: 'user-magnifying-glass' },
    { id: 'assign-direct' as const, text: 'Tillsätt direkt', icon: 'robot' },
    { id: 'assign' as const, text: 'Tillsätt', icon: 'user-check' },
    { id: 'order' as const, text: 'Bemanna', icon: 'people-arrows-left-right' },
    { id: 'remove' as const, text: 'Ta bort resursbehov', icon: 'ban' },
  ];
}

function filterCareNeedActions(actions: ResourceNeedAction[], permissions?: { assess: boolean; manage: boolean; staff: boolean }): ResourceNeedAction[] {
  if (!permissions) return actions;
  return actions.filter(action => action.id === 'open' || action.id === 'comment'
    || (action.id === 'split-series' && (permissions.assess || permissions.manage))
    || (action.id === 'remove' && (permissions.assess || permissions.manage))
    || (action.id === 'order' && (permissions.manage || permissions.staff))
    || (permissions.staff && ['assign', 'assign-direct', 'find-substitute'].includes(action.id)))
    .map(action => action.id === 'order' ? { ...action, text: 'Beställ' } : action);
}

function ResourceNeedsList({ needs, orders, unreadMessageEntities, messageEntities, orgOptions, carePermissions, selectedRoleId, selectedNeedId, selectedOrderId, relatedNeedIds, relatedOrderIds, onSelectNeed, onSelectOrder, onClose, onOpenDetails, onOpenOrder, onOpenSubstitute, onAction, onOrderAction, onDropPass, onOrderAll, onAssignAll, onOpenSeries, onComment, onCreateVacancy, getActivitiesForPerson }: {
  needs: ResourceNeed[];
  orders: ResourceOrder[];
  unreadMessageEntities: Set<string>;
  messageEntities: Set<string>;
  orgOptions: ResourceBoardOrgOption[];
  carePermissions?: { assess: boolean; manage: boolean; staff: boolean };
  selectedRoleId: string;
  selectedNeedId: string | null;
  selectedOrderId: string | null;
  relatedNeedIds: string[];
  relatedOrderIds: string[];
  onSelectNeed: (need: ResourceNeed) => void;
  onSelectOrder: (order: ResourceOrder) => void;
  onClose?: () => void;
  onOpenDetails: (need: ResourceNeed) => void;
  onOpenOrder: (order: ResourceOrder) => void;
  onOpenSubstitute?: (substituteId: string, dateStr: string) => void;
  onAction: (needId: string, action: ResourceNeedAction) => void;
  onOrderAction: (orderId: string, action: OrderContextAction) => void;
  onDropPass: (event: React.DragEvent<HTMLDivElement>) => void;
  onOrderAll: (needIds: string[]) => void;
  onAssignAll?: (needIds: string[]) => void;
  onOpenSeries?: (needIds: string[]) => void;
  onComment: (needIds: string[]) => void;
  onCreateVacancy?: (unitId?: string) => void;
  getActivitiesForPerson: (personId: string, dateStr: string) => ScheduleActivity[];
}) {
  const [needContextMenu, setNeedContextMenu] = useState<{ needId: string; actions: ResourceNeedAction[]; x: number; y: number } | null>(null);
  const [contextOrderId, setContextOrderId] = useState<string | null>(null);
  const [contextOrderActions, setContextOrderActions] = useState<OrderContextAction[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedOrgId, setSelectedOrgId] = useState('all');
  const [timeWindowFilter, setTimeWindowFilter] = useState<ResourceNeedTimeWindow>('all');
  const [selectedNeedIds, setSelectedNeedIds] = useState<string[]>([]);
  useEffect(() => setSelectedNeedIds([]), [statusFilter, selectedOrgId, timeWindowFilter]);
  useEffect(() => {
    if (!needContextMenu) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!(event.target as Element).closest('.schema-resource-needs-context-menu')) setNeedContextMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setNeedContextMenu(null); };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [needContextMenu]);
  const allowedOrgLevels = useMemo<ResourceBoardOrgLevel[]>(() => selectedRoleId === 'admin'
    ? ['education', 'rectorate', 'preschool', 'team', 'department', 'organisation']
    : selectedRoleId === 'chef'
      ? ['rectorate', 'preschool', 'team', 'department', 'organisation']
      : ['preschool', 'team', 'department'], [selectedRoleId]);
  const visibleOrgOptions = useMemo(() => orgOptions.filter(option => allowedOrgLevels.includes(option.level)), [allowedOrgLevels, orgOptions]);
  useEffect(() => {
    if (selectedOrgId !== 'all' && !visibleOrgOptions.some(option => option.id === selectedOrgId)) setSelectedOrgId('all');
  }, [selectedOrgId, visibleOrgOptions]);
  const selectedOrg = visibleOrgOptions.find(option => option.id === selectedOrgId);
  const activeNeeds = needs.filter(need => {
    if (need.status === 'Borttaget') return false;
    if (statusFilter !== 'all' && (need.workflowStatus ?? need.status) !== statusFilter) return false;
    if (selectedOrg && !organisationIncludesItem(selectedOrg, { ...need, unitId: careItemUnitId(need) })) return false;
    if (!matchesResourceNeedTimeWindow(need.dateStr, timeWindowFilter)) return false;
    return true;
  });
  const activeNeedIds = new Set(needs.filter(need => need.status !== 'Borttaget').map(need => need.id));
  const activeOrders = orders.filter(order => {
    if (order.status === 'Avbruten') return false;
    const linkedNeedId = order.id.startsWith('resource-order-') ? order.id.slice('resource-order-'.length) : '';
    if (linkedNeedId && activeNeedIds.has(linkedNeedId)) return false;
    if (statusFilter !== 'all' && order.status !== statusFilter) return false;
    if (selectedOrg && !organisationIncludesItem(selectedOrg, { ...order, unitId: careItemUnitId(order) })) return false;
    if (!matchesResourceNeedTimeWindow(order.dateStr, timeWindowFilter)) return false;
    return true;
  });
  const displayedNeeds = carePermissions ? collapseCareNeedSeries(activeNeeds) : activeNeeds;
  const visibleItems = [
    ...displayedNeeds.map(need => ({ kind: 'need' as const, item: need })),
    ...activeOrders.map(order => ({ kind: 'order' as const, item: order })),
  ].sort((left, right) => left.item.dateStr.localeCompare(right.item.dateStr)
    || left.item.shift.start.localeCompare(right.item.shift.start));
  const allVisibleNeedsSelected = activeNeeds.length > 0 && activeNeeds.every(need => selectedNeedIds.includes(need.id));
  const selectedVisibleNeedCount = activeNeeds.filter(need => selectedNeedIds.includes(need.id)).length;
  const selectedOpenNeedIds = activeNeeds
    .filter(need => selectedNeedIds.includes(need.id) && need.status === 'Öppet' && !need.workflowStatus)
    .map(need => need.id);
  const activityTiles = (item: ResourceNeed | ResourceOrder) => {
    const scheduledActivities = getActivitiesForPerson(item.personId, item.dateStr);
    const activities = item.activities ?? (scheduledActivities.length > 0 ? scheduledActivities
      : carePermissions ? getHospitalActivities(item.personId, parseDate(item.dateStr), item.shift, CARE_ACTIVITY_TYPES) : []);
    if (activities.length === 0) return <span className="schema-resource-need-no-activities">—</span>;
    const activityTypes = carePermissions ? CARE_ACTIVITY_TYPES : HOSPITAL_ACTIVITY_TYPES;
    return <span className="schema-resource-need-activities" aria-label="Passets aktiviteter">
      {activities.map(activity => {
        const presentation = activityTypes[activity.kind];
        return <span key={activity.id} className={`schema-resource-need-activity ${presentation.className}`}
          title={`${presentation.label} · ${activity.start}–${activity.end}`} aria-label={`${presentation.label}, ${activity.start} till ${activity.end}`}>
          {(carePermissions ? CARE_ACTIVITY_ABBREVIATIONS : HOSPITAL_ACTIVITY_ABBREVIATIONS)[activity.kind]}
        </span>;
      })}
    </span>;
  };
  return (
    <div
      className="schema-orders-list schema-resource-needs-list"
      data-feedback-anchor="resource-needs"
      aria-live="polite"
      onDragEnter={event => { if (!carePermissions || carePermissions.assess) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }}
      onDragOver={event => { if (!carePermissions || carePermissions.assess) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={event => { if (!carePermissions || carePermissions.assess) { event.preventDefault(); event.stopPropagation(); onDropPass(event); } }}
    >
      <div className="schema-orders-list-header">
        <div>
          <h2><i className="fa-solid fa-user-clock" aria-hidden="true" /> Resursbehov</h2>
          <p>{carePermissions ? 'Frånvaro, nya resursbehov, extrapass och beställningar med aktuell status.' : 'Frånvaro, resursbehov, extrapass och bemanningsärenden med aktuell status.'}</p>
        </div>
        <div className="schema-orders-header-actions">
          <span className="schema-orders-count">{carePermissions ? displayedNeeds.length : visibleItems.length}</span>
          {carePermissions?.assess && onCreateVacancy && <button type="button" className="schema-create-vacancy-button" onClick={() => onCreateVacancy(CARE_UNIT_BY_ID.has(selectedOrgId) ? selectedOrgId : undefined)} aria-label="Skapa resursbehov" title="Skapa resursbehov"><i className="fa-solid fa-plus" aria-hidden="true" /></button>}
          {onClose && <button className="schema-orders-close" onClick={onClose} aria-label="Stäng resursbehov"><i className="fa-solid fa-xmark" /></button>}
        </div>
      </div>
      <div className={`schema-kanban-filters schema-resource-needs-filters${carePermissions ? ' schema-care-needs-filters' : ''}`}>
        <label className="schema-kanban-org-filter">Organisation
          <select value={selectedOrgId} onChange={event => setSelectedOrgId(event.currentTarget.value)}>
            <option value="all">Alla organisationer</option>
            {(['education', 'rectorate', 'preschool', 'team', 'department', 'organisation'] as ResourceBoardOrgLevel[]).map(level => {
              const levelOptions = visibleOrgOptions.filter(option => option.level === level);
              if (levelOptions.length === 0) return null;
              const levelLabels: Record<ResourceBoardOrgLevel, string> = {
                education: 'Förvaltning', rectorate: 'Område', preschool: 'Förskola', team: 'Team', department: 'Avdelning', organisation: 'Organisation',
              };
              return <optgroup key={level} label={levelLabels[level]}>{levelOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</optgroup>;
            })}
          </select>
        </label>
        <ResourceNeedTimeWindowFilter value={timeWindowFilter} onChange={setTimeWindowFilter} compact />
        <label className="schema-kanban-urgency-filter">Status
          <select value={statusFilter} onChange={event => setStatusFilter(event.currentTarget.value)}>
            <option value="all">Alla statusar</option>
            <option value="Öppet">Öppet</option>
            <option value="Beställd">Beställd</option>
            <option value="Under behandling">Under behandling</option>
            <option value="Förfrågan skickad">Förfrågan skickad</option>
            <option value="Besvarad">Besvarad</option>
            <option value="Tillsatt">Tillsatt</option>
          </select>
        </label>
      </div>
      {(!carePermissions || carePermissions.assess) && <div className="schema-resource-needs-drop-hint"><i className="fa-solid fa-hand-pointer" /> Dra ett pass hit för att skapa ett resursbehov</div>}
      {visibleItems.length === 0 ? (
        <div className="schema-orders-empty"><i className="fa-solid fa-user-clock" /><span>{carePermissions ? 'Inga resursbehov eller beställningar att visa.' : 'Inga resursbehov eller bemanningsärenden att visa.'}</span></div>
      ) : (
        <table className="schema-orders-table">
          <colgroup><col style={{ width: carePermissions ? '22%' : '25%' }} /><col style={{ width: carePermissions ? '25%' : '21%' }} /><col style={{ width: carePermissions ? '28%' : '28%' }} /><col style={{ width: carePermissions ? '25%' : '26%' }} /></colgroup>
          <thead><tr><th className="schema-need-date-heading"><input
            type="checkbox"
            className="schema-resource-need-checkbox"
            aria-label="Välj eller välj av alla visade resursbehov"
            disabled={Boolean(carePermissions && !carePermissions.assess && !carePermissions.manage && !carePermissions.staff)}
            checked={allVisibleNeedsSelected}
            ref={input => { if (input) input.indeterminate = selectedVisibleNeedCount > 0 && !allVisibleNeedsSelected; }}
            onChange={event => setSelectedNeedIds(event.target.checked ? activeNeeds.map(need => need.id) : [])}
          /><span>{carePermissions ? 'Tid' : 'Datum och tid'}</span></th><th>Aktivitet</th><th>Medarbetare och roll</th><th>Status</th></tr></thead>
          <tbody>
            {visibleItems.map(entry => {
              if (entry.kind === 'order') {
                const order = entry.item;
                const assignedSubstitute = order.acceptedSubstituteId
                  ? SUBSTITUTE_CANDIDATES.find(candidate => candidate.id === order.acceptedSubstituteId)?.name
                  : undefined;
                return <tr
                  key={`order:${order.id}`}
                  data-feedback-anchor={`resource-order:${order.id}`}
                  data-native-context-menu="true"
                  className={`schema-order-row schema-resource-order-row${order.status === 'Tillsatt' ? ' schema-resource-need-row-filled' : ''}${selectedOrderId === order.id ? ' schema-order-row-selected' : relatedOrderIds.includes(order.id) ? ' schema-order-row-related' : ''}`}
                  onClick={() => onSelectOrder(order)}
                  onDoubleClick={() => onOpenOrder(order)}
                  onContextMenu={event => {
                    event.preventDefault();
                    onSelectOrder(order);
                    setContextOrderId(order.id);
                    setContextOrderActions(carePermissions && !carePermissions.staff ? [] : getOrderContextActions(order));
                  }}
                  title="Dubbelklicka för detaljer eller högerklicka för åtgärder"
                >
                  <td className="schema-need-date-cell"><div className="schema-need-date-content">
                    <input type="checkbox" className="schema-resource-need-checkbox" aria-label={`Beställning för ${order.personName} ${order.dateStr}`} disabled />
                    <div><time dateTime={order.dateStr} title={fmtDay(parseDate(order.dateStr))} aria-label={fmtDay(parseDate(order.dateStr))}>{carePermissions ? DAY_NAMES[dayIdx(parseDate(order.dateStr))] : order.dateStr}</time><strong>{order.shift.start}–{order.shift.end}</strong></div>
                  </div></td>
                  <td className="schema-need-activity-cell">
                    {carePermissions ? activityTiles(order) : <>
                      <strong className={`schema-resource-need-kind ${order.resourceType === 'extrapass' ? 'schema-resource-need-kind-extra' : 'schema-resource-need-kind-absence'}`}>Beställning</strong>
                      <span>{order.resourceType === 'vikarie' ? 'Vikarie' : 'Extrapass'}</span>
                    </>}
                  </td>
                  <td className="schema-need-person-cell"><strong>{order.personName}</strong><span className="schema-order-person-role">{order.role}</span></td>
                  <td className="schema-resource-need-status-cell schema-context-host">
                    <MessageIndicator hasMessages={messageEntities.has(`order:${order.id}`)} unread={unreadMessageEntities.has(`order:${order.id}`)} className="schema-new-message-indicator-resource" />
                    <span className="schema-order-status">{order.status}</span>
                    <small>{order.handledBy}</small>
                    {order.status === 'Tillsatt' && assignedSubstitute && <small className="schema-order-assigned-substitute">Tillsatt med <SubstituteDetailLink name={assignedSubstitute} substituteId={order.acceptedSubstituteId} dateStr={order.dateStr} onOpen={onOpenSubstitute} /></small>}
                    {(!carePermissions || carePermissions.staff) && <ContextKebabButton className="schema-context-kebab-cell" targetSelector=".schema-resource-order-row" label={`Fler åtgärder för beställning ${order.personName}`} />}
                  </td>
                </tr>;
              }
              const need = entry.item;
              const seriesMembers = carePermissions && need.seriesId
                ? needs.filter(item => item.seriesId === need.seriesId && item.status !== 'Borttaget') : [need];
              const seriesNeedIds = seriesMembers.map(item => item.id);
              const seriesLastDate = seriesMembers.map(item => item.dateStr).sort().slice(-1)[0];
              const linkedOrder = orders.find(order => order.id === `resource-order-${need.id}`);
              const isFilled = need.workflowStatus === 'Tillsatt' || need.status === 'Tillsatt';
              const assignedSubstituteId = need.assignedSubstituteId ?? linkedOrder?.acceptedSubstituteId;
              const assignedSubstituteName = need.assignedSubstituteName
                ?? SUBSTITUTE_CANDIDATES.find(candidate => candidate.id === assignedSubstituteId)?.name;
              return (
              <tr
                key={`need:${need.id}`}
                data-feedback-anchor={`resource-need:${need.id}`}
                data-native-context-menu="true"
                className={`schema-order-row schema-resource-need-row schema-resource-need-row-${need.source === 'pass' ? 'extra' : 'absence'}${need.workflowStatus === 'Tillsatt' || need.status === 'Tillsatt' ? ' schema-resource-need-row-filled' : ''}${selectedNeedId === need.id ? ' schema-resource-need-row-selected' : relatedNeedIds.includes(need.id) ? ' schema-resource-need-row-related' : ''}`}
                onClick={() => onSelectNeed(need)}
                onDoubleClick={() => onOpenDetails(need)}
                onContextMenu={event => {
                  event.preventDefault();
                  onSelectNeed(need);
                  const commentCount = selectedNeedIds.includes(need.id) ? selectedNeedIds.length : seriesMembers.length;
                  const actions = filterCareNeedActions(getResourceNeedActions(need), carePermissions).map(action => action.id === 'comment' && commentCount > 1
                    ? { ...action, text: `Kommentera ${commentCount} markerade` } : action);
                  setNeedContextMenu({ needId: need.id, actions,
                    x: Math.max(8, Math.min(event.clientX, window.innerWidth - 210)),
                    y: Math.max(8, Math.min(event.clientY, window.innerHeight - actions.length * 38 - 16)) });
                }}
                title="Dubbelklicka för detaljer eller högerklicka för åtgärder"
              >
                <td className="schema-need-date-cell"><div className="schema-need-date-content"><input
                    type="checkbox"
                    className="schema-resource-need-checkbox"
                    aria-label={`Välj resursbehov för ${need.personName} ${need.dateStr}${seriesMembers.length > 1 ? `, serie med ${seriesMembers.length} pass` : ''}`}
                    disabled={Boolean(carePermissions && !carePermissions.assess && !carePermissions.manage && !carePermissions.staff)}
                    checked={seriesNeedIds.every(id => selectedNeedIds.includes(id))}
                    onClick={event => event.stopPropagation()}
                    onDoubleClick={event => event.stopPropagation()}
                    onChange={event => setSelectedNeedIds(current => event.target.checked ? Array.from(new Set([...current, ...seriesNeedIds])) : current.filter(id => !seriesNeedIds.includes(id)))}
                  /><div><time dateTime={need.dateStr} title={fmtDay(parseDate(need.dateStr))} aria-label={fmtDay(parseDate(need.dateStr))}>{carePermissions ? DAY_NAMES[dayIdx(parseDate(need.dateStr))] : need.dateStr}</time><strong>{need.shift.start}–{need.shift.end}</strong>
                    {seriesMembers.length > 1 && <small className="schema-need-series-badge" title={`Resursbehovsserie ${need.dateStr}–${seriesLastDate}`}><i className="fa-solid fa-layer-group" /> {seriesMembers.length} pass</small>}
                  </div></div></td>
                <td className="schema-need-activity-cell">
                  {carePermissions ? activityTiles(need) : <>
                    <strong className={`schema-resource-need-kind schema-resource-need-kind-${need.source === 'pass' ? 'extra' : 'absence'}`}>{resourceNeedLabel(need.source)}</strong>
                    {need.source === 'frånvaro' && need.reason && <small>{need.reason}</small>}
                    {need.activities && need.activities.length > 0 && activityTiles(need)}
                  </>}
                </td>
                <td className="schema-need-person-cell"><strong>{need.source === 'pass' ? 'Extrapass' : need.personName}</strong><span className="schema-order-person-role">{need.role}</span></td>
                <td className="schema-resource-need-status-cell schema-context-host">
                  <MessageIndicator hasMessages={seriesMembers.some(item => messageEntities.has(`need:${item.id}`))} unread={seriesMembers.some(item => unreadMessageEntities.has(`need:${item.id}`))} className="schema-new-message-indicator-resource" />
                  <span className={`schema-order-status schema-resource-need-status-${need.workflowStatus === 'Tillsatt' || need.status === 'Tillsatt' ? 'filled' : need.handledBy === 'Maja Andersson' ? 'requester' : 'open'}`}>{need.workflowStatus ?? need.status}</span>
                  <small className={need.handledBy === 'Maja Andersson' ? 'schema-resource-need-owner-requester' : ''}>Hanteras av {need.handledBy}</small>
                  {isFilled && assignedSubstituteName && <small className="schema-order-assigned-substitute">Tillsatt med <SubstituteDetailLink name={assignedSubstituteName} substituteId={assignedSubstituteId} dateStr={need.dateStr} onOpen={onOpenSubstitute} /></small>}
                  {filterCareNeedActions(getResourceNeedActions(need), carePermissions).length > 0 && <ContextKebabButton className="schema-context-kebab-cell" targetSelector=".schema-resource-need-row" label={`Fler åtgärder för resursbehov ${need.personName}`} />}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {(!carePermissions || carePermissions.assess || carePermissions.manage || carePermissions.staff) && <div className="schema-resource-needs-bulk-actions">
        {onOpenSeries && <button className="btn-primary schema-bulk-series-button" disabled={selectedOpenNeedIds.length === 0}
          title={carePermissions?.staff ? 'Tillsätt samma vikarie på valda pass' : undefined}
          onClick={() => onOpenSeries(selectedOpenNeedIds)}>
          <i className="fa-solid fa-layer-group" /> {carePermissions?.staff ? 'Samma vikarie' : 'Skicka passserie'} ({selectedOpenNeedIds.length})
        </button>}
        {(!carePermissions || carePermissions.manage || carePermissions.staff) && <button className="btn-secondary" disabled={selectedOpenNeedIds.length === 0} onClick={() => { onOrderAll(selectedOpenNeedIds); setSelectedNeedIds([]); }}>
          <i className="fa-solid fa-people-arrows-left-right" /> {carePermissions ? 'Beställ' : 'Bemanna'}
        </button>}
        {onAssignAll && (!carePermissions || carePermissions.staff) && <button className="btn-primary" disabled={selectedOpenNeedIds.length === 0} onClick={() => { onAssignAll(selectedOpenNeedIds); setSelectedNeedIds([]); }}>
          <i className="fa-solid fa-robot" /> Tillsätt
        </button>}
      </div>}
      {needContextMenu && createPortal(<div className="schema-resource-needs-context-menu" role="menu"
        style={{ left: needContextMenu.x, top: needContextMenu.y }}>
        {needContextMenu.actions.map(action => <button key={action.id} type="button" role="menuitem" onClick={() => {
          if (action.id === 'comment') {
            const target = needs.find(need => need.id === needContextMenu.needId);
            const seriesIds = target?.seriesId ? needs.filter(need => need.seriesId === target.seriesId && need.status !== 'Borttaget').map(need => need.id) : [needContextMenu.needId];
            onComment(selectedNeedIds.includes(needContextMenu.needId) ? selectedNeedIds : seriesIds);
          }
          else onAction(needContextMenu.needId, action);
          setNeedContextMenu(null);
        }}><i className={`fa-solid fa-${action.icon}`} aria-hidden="true" />{action.text}</button>)}
      </div>, document.body)}
      <ContextMenu
        target=".schema-resource-order-row"
        showEvent="contextmenu"
        dataSource={contextOrderActions}
        itemRender={renderSchemaContextMenuItem}
        onItemClick={event => {
          if (contextOrderId && event.itemData) onOrderAction(contextOrderId, event.itemData as OrderContextAction);
        }}
      />
    </div>
  );
}

function ResourceNeedDetailCard({ need, order, onOpenSubstitute, careMode = false, units = [], canEdit = false, onSaveDetails, onConfirmAssignment, fallbackActivities = [], onDirtyChange, onOpenAbsentPerson }: {
  need: ResourceNeed;
  order?: ResourceOrder;
  onOpenSubstitute?: (substituteId: string, dateStr: string) => void;
  careMode?: boolean;
  units?: CareUnit[];
  canEdit?: boolean;
  onSaveDetails?: (value: NewCareVacancyInput) => void;
  onConfirmAssignment?: () => void;
  fallbackActivities?: ScheduleActivity[];
  onDirtyChange?: (dirty: boolean) => void;
  onOpenAbsentPerson?: (personId: string) => void;
}) {
  return (
    <div className="order-detail-card">
      {careMode && <CareStaffingDetails key={need.id}
        initial={careStaffingInput(need, fallbackActivities)} units={units} defaultUnitId={careItemUnitId(need) ?? ''}
        canEdit={canEdit} onSave={onSaveDetails} onDirtyChange={onDirtyChange} assignmentNeedsReview={need.assignmentNeedsReview || order?.assignmentNeedsReview}
        absenceInfo={need.source === 'frånvaro' || need.reason ? { personId: need.personId, personName: need.personName, reason: need.reason } : undefined}
        onOpenAbsentPerson={onOpenAbsentPerson}
        onConfirmAssignment={onConfirmAssignment} />}
      {!careMode && <DetailSection title="Behovsöversikt" icon="fa-user-clock"><dl className="schema-detail-facts">
        <DetailFact label="Behovstyp">{resourceNeedLabel(need.source)}</DetailFact>
        <DetailFact label="Orsak">{need.reason ?? 'Skapat från pass'}</DetailFact>
        <DetailFact label="Skapat av">{need.createdBy}</DetailFact>
        <DetailFact label="Hanteras av">{need.handledBy}</DetailFact>
        {need.assignedSubstituteId && <DetailFact label="Tillsatt med"><SubstituteDetailLink name={need.assignedSubstituteName ?? SUBSTITUTE_CANDIDATES.find(candidate => candidate.id === need.assignedSubstituteId)?.name ?? 'Vikarie'} substituteId={need.assignedSubstituteId} dateStr={need.dateStr} onOpen={onOpenSubstitute} /></DetailFact>}
      </dl></DetailSection>}
      {!careMode && need.activities && need.activities.length > 0 && <DetailSection title="Aktiviteter" icon="fa-list-check"><dl className="schema-detail-facts">
        {need.activities.map(activity => <DetailFact key={activity.id} label={activity.label}>{activity.start}–{activity.end}</DetailFact>)}
      </dl></DetailSection>}
      {order && <DetailSection title="Kopplad beställning" icon="fa-people-arrows-left-right"><dl className="schema-detail-facts">
        <DetailFact label="Status">{order.status}</DetailFact>
        <DetailFact label="Initierat av">{order.orderedBy}</DetailFact>
        <DetailFact label="Ansvarig handläggare">{order.handledBy}</DetailFact>
      </dl></DetailSection>}
    </div>
  );
}

function CareStaffingCaseCard({ need, order, candidates, units, canEdit, onSaveDetails, onDirtyChange, onConfirmAssignment, onOpenSubstitute, onOpenAbsentPerson, fallbackActivities, orderDraft, onOrderDraftMessageChange, seriesMembers, onSelectSeriesMember }: {
  need?: ResourceNeed;
  order?: ResourceOrder;
  candidates: SubstituteCandidate[];
  units: CareUnit[];
  canEdit: boolean;
  onSaveDetails: (value: NewCareVacancyInput) => void;
  onDirtyChange: (dirty: boolean) => void;
  onConfirmAssignment?: () => void;
  onOpenSubstitute?: (substituteId: string, dateStr: string) => void;
  onOpenAbsentPerson: (personId: string) => void;
  fallbackActivities: ScheduleActivity[];
  orderDraft?: ResourceOrderDialogState | null;
  onOrderDraftMessageChange?: (message: string) => void;
  seriesMembers?: ResourceNeed[];
  onSelectSeriesMember?: (need: ResourceNeed) => void;
}) {
  const item = need ?? order;
  if (!item) return null;
  return <div className="order-detail-card">
    {seriesMembers && seriesMembers.length > 1 && <DetailSection title={`Resursbehovsserie · ${seriesMembers.length} pass`} icon="fa-layer-group">
      <div className="care-staffing-series-members">{[...seriesMembers].sort((a, b) => a.dateStr.localeCompare(b.dateStr)).map(member =>
        <button key={member.id} type="button" className={member.id === item.id ? 'active' : ''} onClick={() => onSelectSeriesMember?.(member)}>
          {fmtDay(parseDate(member.dateStr))} · {member.shift.start}–{member.shift.end}
        </button>)}</div>
    </DetailSection>}
    <CareStaffingDetails key={item.id}
      initial={careStaffingInput(item, fallbackActivities)} units={units} defaultUnitId={careItemUnitId(item) ?? ''}
      canEdit={canEdit} onSave={onSaveDetails} onDirtyChange={onDirtyChange}
      assignmentNeedsReview={Boolean(need?.assignmentNeedsReview || order?.assignmentNeedsReview)}
      absenceInfo={need && (need.source === 'frånvaro' || need.reason)
        ? { personId: need.personId, personName: need.personName, reason: need.reason } : undefined}
      onOpenAbsentPerson={onOpenAbsentPerson} onConfirmAssignment={onConfirmAssignment} />
    {orderDraft && <DetailSection title="Beställning" icon="fa-cart-shopping">
      <label className="care-staffing-order-message">Ytterligare information till den hanterande enheten
        <textarea value={orderDraft.message ?? ''} onChange={event => onOrderDraftMessageChange?.(event.currentTarget.value)} rows={4}
          placeholder="Skriv eventuell information till beställningen..." />
      </label>
    </DetailSection>}
    {order && <DetailSection title="Beställning" icon="fa-people-arrows-left-right"><dl className="schema-detail-facts">
      <DetailFact label="Status">{order.status}</DetailFact>
      <DetailFact label="Initierat av">{order.orderedBy}</DetailFact>
      <DetailFact label="Ansvarig handläggare">{order.handledBy}</DetailFact>
      {order.acceptedSubstituteId && <DetailFact label="Tillsatt med"><SubstituteDetailLink
        name={candidates.find(candidate => candidate.id === order.acceptedSubstituteId)?.name ?? 'Vikarie bokad'}
        substituteId={order.acceptedSubstituteId} dateStr={order.dateStr} onOpen={onOpenSubstitute} /></DetailFact>}
    </dl></DetailSection>}
  </div>;
}

// ─── Main component ───────────────────────────────────────────────────────────

interface SchemaProps {
  breadcrumbSectionLabel?: string;
  hideMinimumStaffing?: boolean;
  useAlternativeOrganisationVisualization?: boolean;
  resourceNeedPrototype?: boolean;
  alwaysShowResourceNeeds?: boolean;
  careOrganisation?: boolean;
  initialActiveView?: 'schema' | 'orders';
}

export const Schema = ({
  breadcrumbSectionLabel = 'Tid & Bemanning',
  hideMinimumStaffing = false,
  useAlternativeOrganisationVisualization = false,
  resourceNeedPrototype = false,
  alwaysShowResourceNeeds = false,
  careOrganisation = false,
  initialActiveView = 'schema',
}: SchemaProps) => {
  const navigateTo = useNavigate();
  useEffect(() => {
    const closePopupOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const visiblePopups = [...document.querySelectorAll<HTMLElement>('.dx-popup-wrapper')]
        .filter(popup => popup.getClientRects().length > 0 && getComputedStyle(popup).visibility !== 'hidden');
      const closeButton = visiblePopups[visiblePopups.length - 1]?.querySelector<HTMLElement>('.dx-closebutton');
      if (!closeButton) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeButton.click();
    };
    document.addEventListener('keydown', closePopupOnEscape, true);
    return () => document.removeEventListener('keydown', closePopupOnEscape, true);
  }, []);
  const automation = useOptionalAutomation();
  const { selectedOrganisation, selectedRoleId, selectedCarePersona } = useRole();
  const careAccessibleUnits = useMemo(() => careOrganisation
    ? CARE_UNITS.filter(unit => !unit.poolKind && canSeeCareUnit(selectedCarePersona, unit))
    : [], [careOrganisation, selectedCarePersona]);
  const careAccessibleUnitIds = useMemo(() => new Set(careAccessibleUnits.map(unit => unit.id)), [careAccessibleUnits]);
  const defaultCareGroupId = careAccessibleUnits[0] ? `care:unit:${careAccessibleUnits[0].id}` : '';
  const careCanAssess = !careOrganisation || selectedCarePersona.permissions.includes('assess');
  const careCanStaff = !careOrganisation || selectedCarePersona.permissions.includes('staff');
  const careCanManage = !careOrganisation || selectedCarePersona.permissions.includes('manage');
  const feedbackView = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('feedbackView');
  const feedbackDialog = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('feedbackDialog');
  const feedbackViewParts = feedbackView?.match(/^(schema|orders|resource-needs):(dag|arbetsvecka|vecka|sjuDagar|femDagar|manad|period|ar):(\d{4}-\d{2}-\d{2})$/);
  const isActivityTimelineScenario = selectedOrganisation === 'schoolTimeline';
  const hasActivityTimeline = isActivityTimelineScenario || alwaysShowResourceNeeds;
  const breadcrumbItems: BreadcrumbItem[] = [
    { label: 'Heroma', href: '/' },
    { label: breadcrumbSectionLabel },
    { label: 'Schema', isActive: true },
  ];

  // ── Filter state ──
  const [selectedGroups, setSelectedGroups] = useState<string[]>(() => defaultCareGroupId ? [defaultCareGroupId] : []);
  const [careEmployeeSort, setCareEmployeeSort] = useState<CareEmployeeSortMode>('unit-role');
  const [selectedActivityFilters, setSelectedActivityFilters] = useState<ActivityFilterKind[]>([]);
  const [selectedPass,   setSelectedPass]   = useState('alla');
  const [textFilter,     setTextFilter]     = useState('');
  const [period,         setPeriod]         = useState<PeriodType>(() => feedbackViewParts ? feedbackViewParts[2] as PeriodType : 'vecka');
  const [showVacancies,  setShowVacancies]  = useState(false);
  const [showAbsences, setShowAbsences] = useState(false);
  const [showOrders,     setShowOrders]     = useState(false);
  const [showResourceNeeds, setShowResourceNeeds] = useState(false);
  const [activeView,     setActiveView]     = useState<'schema' | 'orders' | 'resource-needs'>(() => feedbackViewParts ? feedbackViewParts[1] as 'schema' | 'orders' | 'resource-needs' : initialActiveView);
  const [viewStart, setViewStart] = useState<Date>(() => feedbackViewParts ? parseDate(feedbackViewParts[3]) : initialPeriodStart('vecka', new Date(TODAY_STR)));

  // ── Fills ──
  const [fills, setFills] = useState<ShiftFill[]>(INITIAL_FILLS);
  useEffect(() => {
    setFills(current => {
      const next = current.filter(fill => !(fill.person.name === 'Anna Viksson' && !fill.substituteId));
      return next.length === current.length ? current : next;
    });
  }, []);
  const [remainingPasses, setRemainingPasses] = useState<RemainingPass[]>(INITIAL_REMAINING_PASSES);
  const [activityFills, setActivityFills] = useState<Record<string, ActivityFill>>({});
  const [assignmentFailures, setAssignmentFailures] = useState<Record<string, string>>({});
  const [resourceOrders, setResourceOrders] = useState<ResourceOrder[]>([]);
  const resourceOrdersRef = useRef(resourceOrders);
  const [resourceNeeds, setResourceNeeds] = useState<ResourceNeed[]>(() => {
    if (!careOrganisation) return [];
    const noReplacement = loadNoReplacementKeys();
    return createCareAbsenceNeeds().map(need => noReplacement.has(`${need.personId}|${need.dateStr}`)
      ? { ...need, status: 'Borttaget' as const } : need);
  });
  const [seriesTargets, setSeriesTargets] = useState<PassSeriesTarget[] | null>(null);
  const [seriesCandidateId, setSeriesCandidateId] = useState('');
  const [selectedScheduleCellKeys, setSelectedScheduleCellKeys] = useState<string[]>([]);
  const [selectedSchedulePersonIds, setSelectedSchedulePersonIds] = useState<string[]>([]);
  const selectedScheduleItemCount = selectedScheduleCellKeys.length + selectedSchedulePersonIds.length;
  const selectedScheduleCellKeySet = useMemo(() => new Set(selectedScheduleCellKeys), [selectedScheduleCellKeys]);
  const selectedSchedulePersonIdSet = useMemo(() => new Set(selectedSchedulePersonIds), [selectedSchedulePersonIds]);
  const scheduleSelectionAnchorRef = useRef<ScheduleSelectionAnchor | null>(null);
  const [scheduleSelectionMenu, setScheduleSelectionMenu] = useState<ScheduleSelectionMenu | null>(null);
  const [scheduleSelectionComment, setScheduleSelectionComment] = useState<ScheduleSelectionTargets | null>(null);
  const [scheduleSelectionCommentText, setScheduleSelectionCommentText] = useState('');
  const [highlightedScheduleObject, setHighlightedScheduleObject] = useState<{ personId: string; dateStr: string; activityId?: string } | null>(null);
  const [highlightedNeedId, setHighlightedNeedId] = useState<string | null>(null);
  const [highlightedOrderId, setHighlightedOrderId] = useState<string | null>(null);
  const [highlightedPersonId, setHighlightedPersonId] = useState<string | null>(null);
  const [highlightedCandidateId, setHighlightedCandidateId] = useState<string | null>(null);
  const [highlightedCandidateBooking, setHighlightedCandidateBooking] = useState<{ candidateId: string; dateStr: string } | null>(null);
  const [resourceNeedDetail, setResourceNeedDetail] = useState<ResourceNeed | null>(null);
  const [newVacancyUnitId, setNewVacancyUnitId] = useState<string | null>(null);
  const [pendingNewCareAction, setPendingNewCareAction] = useState<{ needId: string; action: ResourceNeedAction } | null>(null);
  const handledNewCareActionRef = useRef<string | null>(null);
  const [commentNeedIds, setCommentNeedIds] = useState<string[]>([]);
  const [commentText, setCommentText] = useState('');
  const [resourceNeedActivities, setResourceNeedActivities] = useState<Record<string, CaseActivity[]>>(() => careOrganisation ? initialCareMessageActivities() : {});
  const [resourceNeedAssignmentId, setResourceNeedAssignmentId] = useState<string | null>(null);
  const [resourceNeedOrderTargetId, setResourceNeedOrderTargetId] = useState<string | null>(null);
  const automationProcessedNeedIdsRef = useRef<Set<string>>(new Set());
  const [vacancyKeys, setVacancyKeys] = useState<string[]>([]);
  const [noReplacementKeys, setNoReplacementKeys] = useState<Set<string>>(loadNoReplacementKeys);
  useEffect(() => {
    try { localStorage.setItem(NO_REPLACEMENT_STORAGE_KEY, JSON.stringify([...noReplacementKeys])); } catch { /* Local storage may be unavailable. */ }
  }, [noReplacementKeys]);

  // ── Sub panel ──
  const [subPanelState,   setSubPanelState]   = useState<SubPanelState | null>(null);
  const [subPanelOpen,    setSubPanelOpen]    = useState(false);
  const [passToReveal, setPassToReveal] = useState<{ personId: string; dateStr: string } | null>(null);
  const [substituteAvailabilityOverrides, setSubstituteAvailabilityOverrides] = useState<SubstituteAvailabilityOverrides>(() =>
    CARE_PARTIAL_ABSENCE_EXAMPLE ? {
      [substituteAvailabilityKey(internalCandidateId(CARE_PARTIAL_ABSENCE_EXAMPLE.personId), CARE_PARTIAL_ABSENCE_EXAMPLE.dateStr)]:
        CARE_SAME_DAY_AVAILABILITY_EXAMPLE,
    } : {});
  const [substituteAbsences, setSubstituteAbsences] = useState<SubstituteAbsences>({});
  const [substituteDetailState, setSubstituteDetailState] = useState<SubstituteDetailState | null>(null);
  const [compensationPreferences, setCompensationPreferences] = useState<Record<string, CompensationPreference>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CANDIDATE_COMPENSATION_STORAGE_KEY) ?? '{}') as Record<string, unknown>;
      return Object.fromEntries(Object.entries(saved).filter(([, value]) => value === 'tid' || value === 'pengar')) as Record<string, CompensationPreference>;
    } catch { return {}; }
  });
  useEffect(() => {
    try { localStorage.setItem(CANDIDATE_COMPENSATION_STORAGE_KEY, JSON.stringify(compensationPreferences)); } catch { /* Local storage may be unavailable. */ }
  }, [compensationPreferences]);
  const [returnToSubstitutePanel, setReturnToSubstitutePanel] = useState(false);

  // ── Vikarie panel ──
  const [subPanelBrowseAll, setSubPanelBrowseAll] = useState(false);

  // ── Confirm dialog ──
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [openRequestState, setOpenRequestState] = useState<OpenRequestState | null>(null);
  const [resourceOrderDialogState, setResourceOrderDialogState] = useState<ResourceOrderDialogState | null>(null);
  const [careOrderDraftMessages, setCareOrderDraftMessages] = useState<CaseActivity[]>([]);
  const [orderDetail, setOrderDetail] = useState<ResourceOrder | null>(null);
  const [staffingCaseDetailsDirty, setStaffingCaseDetailsDirty] = useState(false);
  const [orderAssignment, setOrderAssignment] = useState<ResourceOrder | null>(null);
  const [orderActivities, setOrderActivities] = useState<Record<string, CaseActivity[]>>({});
  const [passActivities, setPassActivities] = useState<Record<string, CaseActivity[]>>({});
  const [personActivities, setPersonActivities] = useState<Record<string, CaseActivity[]>>({});
  const [substituteActivities, setSubstituteActivities] = useState<Record<string, CaseActivity[]>>({});
  const [unreadMessageEntities, setUnreadMessageEntities] = useState<Set<string>>(() => {
    const newMessageNeed = careOrganisation ? CARE_DEMO_MESSAGE_NEEDS[1] : undefined;
    return new Set(newMessageNeed ? [
      `need:${newMessageNeed.id}`,
      `pass:${newMessageNeed.personId}|${newMessageNeed.dateStr}`,
      `person:${newMessageNeed.personId}`,
    ] : []);
  });
  const messageEntities = useMemo(() => {
    const keys = new Set<string>();
    Object.entries(passActivities).forEach(([passKey, activities]) => {
      if (activities.some(isConversationMessage)) keys.add(`pass:${passKey}`);
    });
    Object.entries(resourceNeedActivities).forEach(([needId, activities]) => {
      if (!activities.some(isConversationMessage)) return;
      keys.add(`need:${needId}`);
      const need = resourceNeeds.find(item => item.id === needId);
      if (need) keys.add(`pass:${need.personId}|${need.dateStr}`);
    });
    Object.entries(orderActivities).forEach(([orderId, activities]) => {
      if (!activities.some(isConversationMessage)) return;
      keys.add(`order:${orderId}`);
      const order = resourceOrders.find(item => item.id === orderId);
      if (order && !order.personId.startsWith('open-request-')) keys.add(`pass:${order.personId}|${order.dateStr}`);
      const linkedNeedId = orderId.startsWith('resource-order-') ? orderId.slice('resource-order-'.length) : '';
      if (linkedNeedId && resourceNeeds.some(need => need.id === linkedNeedId)) keys.add(`need:${linkedNeedId}`);
    });
    return keys;
  }, [orderActivities, passActivities, resourceNeedActivities, resourceNeeds, resourceOrders]);

  const markMessageEntitiesUnread = useCallback((keys: string[]) => {
    if (keys.length === 0) return;
    setUnreadMessageEntities(current => {
      const additions = keys.filter(key => !current.has(key));
      if (additions.length === 0) return current;
      return new Set([...current, ...additions]);
    });
  }, []);
  const markMessageEntitiesRead = useCallback((keys: string[]) => {
    if (keys.length === 0) return;
    setUnreadMessageEntities(current => {
      if (!keys.some(key => current.has(key))) return current;
      const next = new Set(current);
      keys.forEach(key => next.delete(key));
      return next;
    });
  }, []);

  useEffect(() => {
    resourceOrdersRef.current = resourceOrders;
  }, [resourceOrders]);
  useEffect(() => {
    setOrderDetail(current => current ? resourceOrders.find(order => order.id === current.id) ?? current : current);
  }, [resourceOrders]);
  useEffect(() => {
    setResourceNeedDetail(current => current ? resourceNeeds.find(need => need.id === current.id) ?? current : current);
  }, [resourceNeeds]);

  const addOrderActivity = useCallback((orderId: string, activity: Omit<CaseActivity, 'id'>) => {
    const newActivity = { ...activity, id: Date.now() + Math.floor(Math.random() * 1000) };
    setOrderActivities(current => ({
      ...current,
      [orderId]: [...(current[orderId] ?? []), newActivity],
    }));
    if (isConversationMessage(activity) && activity.author !== 'Du' && !activity.isCurrentUser) {
      const order = resourceOrders.find(item => item.id === orderId);
      const keys = [`order:${orderId}`];
      if (order && !order.personId.startsWith('open-request-')) keys.push(`pass:${order.personId}|${order.dateStr}`, `person:${order.personId}`);
      if (orderId.startsWith('resource-order-') && resourceNeeds.some(need => need.id === orderId.slice('resource-order-'.length))) {
        keys.push(`need:${orderId.slice('resource-order-'.length)}`);
      }
      markMessageEntitiesUnread(keys);
    }
  }, [markMessageEntitiesUnread, resourceNeeds, resourceOrders]);
  const addResourceNeedActivity = useCallback((needId: string, activity: Omit<CaseActivity, 'id'>) => {
    const newActivity = { ...activity, id: Date.now() + Math.floor(Math.random() * 1000) };
    setResourceNeedActivities(current => ({
      ...current,
      [needId]: [...(current[needId] ?? []), newActivity],
    }));
    if (isConversationMessage(activity) && activity.author !== 'Du' && !activity.isCurrentUser) {
      const need = resourceNeeds.find(item => item.id === needId);
      const keys = [`need:${needId}`];
      if (need) keys.push(`pass:${need.personId}|${need.dateStr}`, `person:${need.personId}`);
      markMessageEntitiesUnread(keys);
    }
  }, [markMessageEntitiesUnread, resourceNeeds]);
  const createStandaloneCareVacancy = useCallback((vacancy: NewCareVacancyInput, draftActivities: CaseActivity[] = [], afterCreateAction?: ResourceNeedActionId) => {
    if (!careOrganisation || !careCanAssess || !careAccessibleUnitIds.has(vacancy.unitId)) return;
    const id = `care-vacancy-${crypto.randomUUID()}`;
    const need: ResourceNeed = {
      id, personId: id, unitId: vacancy.unitId, personName: 'Resursbehov', role: vacancy.role,
      dateStr: vacancy.dateStr, shift: vacancy.shift, source: 'vakans', status: 'Öppet',
      activities: vacancy.activities.map((activity, index) => ({ ...activity,
        id: `${id}-activity-${index + 1}`, employeeId: id, dateStr: vacancy.dateStr })),
      createdBy: selectedCarePersona.name, handledBy: 'Central bemanning',
    };
    setResourceNeeds(current => [...current, need]);
    addResourceNeedActivity(id, {
      type: 'status', author: selectedCarePersona.name, initials: initialsFromName(selectedCarePersona.name), time: 'Just nu',
      text: 'Resursbehov skapades', detail: `${careWorkplace(id, vacancy.unitId)} · ${vacancy.role} · ${vacancy.dateStr} · ${vacancy.shift.start}–${vacancy.shift.end}`,
    });
    draftActivities.forEach(activity => addResourceNeedActivity(id, activity));
    setNewVacancyUnitId(null);
    setResourceNeedDetail(need);
    if (afterCreateAction) {
      const action = getResourceNeedActions(need).find(item => item.id === afterCreateAction);
      if (action) setPendingNewCareAction({ needId: id, action });
    }
  }, [addResourceNeedActivity, careAccessibleUnitIds, careCanAssess, careOrganisation, selectedCarePersona.name]);
  const openNeedComment = useCallback((needIds: string[]) => {
    const selected = new Set(needIds);
    const eligible = resourceNeeds.filter(need => selected.has(need.id) && need.status !== 'Borttaget'
      && (!careOrganisation || careAccessibleUnitIds.has(careItemUnitId(need) ?? '')));
    if (eligible.length === 0) return;
    setCommentNeedIds(eligible.map(need => need.id));
    setCommentText('');
  }, [careAccessibleUnitIds, careOrganisation, resourceNeeds]);
  const submitNeedComment = useCallback(() => {
    const comment = commentText.trim();
    if (!comment || commentNeedIds.length === 0) return;
    commentNeedIds.forEach(needId => addResourceNeedActivity(needId, {
      type: 'message', author: careOrganisation ? selectedCarePersona.name : 'Du',
      initials: careOrganisation ? initialsFromName(selectedCarePersona.name) : 'JV',
      time: 'Just nu', text: comment, isCurrentUser: true,
    }));
    setCommentNeedIds([]);
    setCommentText('');
  }, [addResourceNeedActivity, careOrganisation, commentNeedIds, commentText, selectedCarePersona.name]);
  const updateLinkedNeedAfterBooking = useCallback((order: ResourceOrder, substituteId: string, substituteName: string) => {
    const needId = order.id.startsWith('resource-order-') ? order.id.slice('resource-order-'.length) : '';
    const need = resourceNeeds.find(item => item.id === needId);
    if (!need) return;
    setResourceNeeds(current => current.map(item => item.id === needId
      ? { ...item, status: 'Tillsatt' as const, workflowStatus: 'Tillsatt', assignedSubstituteId: substituteId, assignedSubstituteName: substituteName, handledBy: order.handledBy }
      : item));
    addResourceNeedActivity(needId, {
      type: 'assignment', author: 'Du', initials: 'JV', time: 'Just nu',
      text: 'Resursbehovet bokades', detail: `${substituteName} · ${order.shift.start}–${order.shift.end}`,
    });
  }, [addResourceNeedActivity, resourceNeeds]);
  const updateLinkedNeedWorkflowStatus = useCallback((orderId: string, workflowStatus?: ResourceOrderStatus, handledBy?: string) => {
    const needId = orderId.startsWith('resource-order-') ? orderId.slice('resource-order-'.length) : '';
    if (!needId) return;
    setResourceNeeds(current => current.map(need => need.id === needId
      ? {
          ...need,
          workflowStatus,
          ...(workflowStatus === 'Tillsatt' ? { status: 'Tillsatt' as const } : workflowStatus ? {} : { status: 'Öppet' as const }),
          ...(handledBy ? { handledBy } : {}),
        }
      : need));
  }, []);
  const addPassActivity = useCallback((passKey: string, activity: Omit<CaseActivity, 'id'>) => {
    const newActivity = { ...activity, id: Date.now() + Math.floor(Math.random() * 1000) };
    setPassActivities(current => ({
      ...current,
      [passKey]: [...(current[passKey] ?? []), newActivity],
    }));
    if (isConversationMessage(activity) && activity.author !== 'Du' && !activity.isCurrentUser) {
      const separatorIndex = passKey.lastIndexOf('|');
      const personId = separatorIndex >= 0 ? passKey.slice(0, separatorIndex) : '';
      markMessageEntitiesUnread([
        `pass:${passKey}`,
        ...(personId ? [`person:${personId}`] : []),
      ]);
    }
  }, [markMessageEntitiesUnread]);
  const addPersonActivity = useCallback((personId: string, activity: Omit<CaseActivity, 'id'>) => {
    const newActivity = { ...activity, id: Date.now() + Math.floor(Math.random() * 1000) };
    setPersonActivities(current => ({
      ...current,
      [personId]: [...(current[personId] ?? []), newActivity],
    }));
    if (isConversationMessage(activity) && activity.author !== 'Du' && !activity.isCurrentUser) markMessageEntitiesUnread([`person:${personId}`]);
  }, [markMessageEntitiesUnread]);
  const addSubstituteActivity = useCallback((substituteId: string, activity: Omit<CaseActivity, 'id'>) => {
    const newActivity = { ...activity, id: Date.now() + Math.floor(Math.random() * 1000) };
    setSubstituteActivities(current => ({
      ...current,
      [substituteId]: [...(current[substituteId] ?? []), newActivity],
    }));
    if (isConversationMessage(activity) && activity.author !== 'Du' && !activity.isCurrentUser) markMessageEntitiesUnread([`substitute:${substituteId}`]);
  }, [markMessageEntitiesUnread]);
  const scheduleCandidateReply = useCallback((order: ResourceOrder, needId?: string) => {
    const firstInvite = order.invitedSubstitutes[0];
    if (!firstInvite) return;
    window.setTimeout(() => {
      const latestOrder = resourceOrdersRef.current.find(item => item.id === order.id);
      if (!latestOrder || latestOrder.status !== 'Förfrågan skickad') return;
      const invitedCandidate = latestOrder.invitedSubstitutes.find(candidate => candidate.substituteId === firstInvite.substituteId);
      if (!invitedCandidate || invitedCandidate.response !== 'Avvaktar') return;

      setResourceOrders(current => current.map(item => item.id === order.id && item.status === 'Förfrågan skickad'
        ? { ...item, status: 'Besvarad', invitedSubstitutes: item.invitedSubstitutes.map(candidate => candidate.substituteId === firstInvite.substituteId
          ? { ...candidate, response: 'Tillgänglig', responseText: 'Jag kan ta passet.' }
          : candidate) }
        : item));
      updateLinkedNeedWorkflowStatus(order.id, 'Besvarad', latestOrder.handledBy);
      const reply: Omit<CaseActivity, 'id'> = {
        type: 'message', author: invitedCandidate.name, initials: initialsFromName(invitedCandidate.name), time: 'Just nu',
        text: 'Jag kan ta passet.', detail: `${order.personName} · ${order.dateStr} · ${order.shift.start}–${order.shift.end}`,
      };
      addOrderActivity(order.id, reply);
      if (!order.personId.startsWith('open-request-')) addPassActivity(`${order.personId}|${order.dateStr}`, reply);
      if (needId) addResourceNeedActivity(needId, reply);
      addSubstituteActivity(invitedCandidate.substituteId, reply);
      markMessageEntitiesUnread([
        `order:${order.id}`,
        ...(!order.personId.startsWith('open-request-') ? [`pass:${order.personId}|${order.dateStr}`] : []),
        ...(needId ? [`need:${needId}`] : []),
      ]);
    }, 20_000);
  }, [addOrderActivity, addPassActivity, addResourceNeedActivity, addSubstituteActivity, markMessageEntitiesUnread, updateLinkedNeedWorkflowStatus]);
  const [absenceDialogState, setAbsenceDialogState] = useState<AbsenceDialogState | null>(null);

  // ── Shift detail dialog ──
  const [detailState, setDetailState] = useState<DetailState | null>(null);
  const [personDetailId, setPersonDetailId] = useState<string | null>(null);
  const [personDetailDate, setPersonDetailDate] = useState('');
  useEffect(() => {
    if (!careOrganisation) return;
    setSelectedScheduleCellKeys([]);
    setSelectedSchedulePersonIds([]);
    scheduleSelectionAnchorRef.current = null;
    setScheduleSelectionMenu(null);
    setScheduleSelectionComment(null);
    setDetailState(null);
    setPersonDetailId(null);
    setResourceNeedDetail(null);
    setOrderDetail(null);
    setSubstituteDetailState(null);
    setSubPanelOpen(false);
    setSubPanelState(null);
    setConfirmState(null);
    setOpenRequestState(null);
    setResourceOrderDialogState(null);
  }, [careOrganisation, selectedCarePersona.id]);
  useEffect(() => {
    if (!scheduleSelectionMenu) return;
    const closeOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.schema-selection-context-menu')) setScheduleSelectionMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setScheduleSelectionMenu(null); };
    const closeOnResize = () => setScheduleSelectionMenu(null);
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', closeOnResize);
    const focusFrame = window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.schema-selection-context-menu button:not(:disabled)')?.focus({ preventScroll: true });
    });
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', closeOnResize);
      window.cancelAnimationFrame(focusFrame);
    };
  }, [scheduleSelectionMenu]);

  // ── Context menu ──
  const [absenceVersion, setAbsenceVersion] = useState(0);
  const toggleNoReplacement = useCallback((personId: string, dateStr: string) => {
    const key = `${personId}|${dateStr}`;
    if (!careOrganisation || !careCanAssess || !RUNTIME_ABSENCE_SHIFTS[key]) return;
    const removing = noReplacementKeys.has(key);
    const relatedNeeds = resourceNeeds.filter(need => need.personId === personId
      && (need.sourceDateStr ?? need.dateStr) === dateStr && need.status !== 'Borttaget');
    const relatedNeedIds = new Set(relatedNeeds.map(need => need.id));
    const relatedOrders = resourceOrders.filter(order => order.status !== 'Avbruten'
      && (relatedNeedIds.has(order.id.replace(/^resource-order-/, ''))
        || order.personId === personId && order.dateStr === dateStr));
    const relatedOrderIds = new Set(relatedOrders.map(order => order.id));
    if (!removing && (fills.some(fill => fill.personId === personId && fill.dateStr === dateStr)
      || hasAssignedActivityForPass(activityFills, key)
      || remainingPasses.some(pass => pass.id === personId && pass.dateStr === dateStr && pass.assignedSubstituteId)
      || relatedNeeds.some(need => need.status === 'Tillsatt' || need.assignedSubstituteId)
      || relatedOrders.some(order => order.status === 'Tillsatt' || order.acceptedSubstituteId))) return;
    if (!removing) {
      setResourceNeeds(current => current.map(need => relatedNeedIds.has(need.id) && need.status !== 'Borttaget'
        ? { ...need, status: 'Borttaget' } : need));
      setResourceOrders(current => current.map(order => relatedOrderIds.has(order.id) && order.status !== 'Avbruten'
        ? { ...order, status: 'Avbruten' } : order));
    }
    setNoReplacementKeys(current => {
      const next = new Set(current);
      if (removing) next.delete(key); else next.add(key);
      return next;
    });
    const activity: Omit<CaseActivity, 'id'> = {
      type: 'status', author: selectedCarePersona.name, initials: initialsFromName(selectedCarePersona.name), time: 'Just nu',
      text: removing ? 'Ersätt ej togs bort' : 'Ersätt ej markerades',
      detail: removing
        ? 'Passet kan återigen bemannas. Ett nytt resursbehov skapas inte automatiskt.'
        : ['Frånvaropasset ska inte ersättas.',
          relatedNeeds.length ? `${relatedNeeds.length} resursbehov togs bort från den aktiva listan.` : '',
          relatedOrders.length ? `${relatedOrders.length} beställningar avbröts.` : ''].filter(Boolean).join(' '),
    };
    addPassActivity(key, activity);
    relatedNeeds.forEach(need => addResourceNeedActivity(need.id, activity));
    relatedOrders.forEach(order => addOrderActivity(order.id, activity));
    setAbsenceVersion(version => version + 1);
  }, [activityFills, addOrderActivity, addPassActivity, addResourceNeedActivity, careCanAssess, careOrganisation, fills, noReplacementKeys, remainingPasses, resourceNeeds, resourceOrders, selectedCarePersona.name]);
  const [contextActions, setContextActions] = useState<ContextAction[]>(() => getContextActions('vacant', resourceNeedPrototype, false, false, careOrganisation));
  const [personContextId, setPersonContextId] = useState<string | null>(null);
  const [organisationMenu, setOrganisationMenu] = useState<OrganisationGroup | null>(null);
  const [organisationSettings, setOrganisationSettings] = useState<OrganisationGroup | null>(null);
  const [minimumValues, setMinimumValues] = useState<Record<string, number>>({});
  const [minimumDraft, setMinimumDraft] = useState(0);
  const [minimumPassType, setMinimumPassType] = useState('dag');

  // ── Refs ──
  const ctxRef           = useRef<{ personId: string; dateStr: string; type: ContextTargetType; activity?: ScheduleActivity; fromPersonDetail?: boolean; fromPassDetail?: boolean } | null>(null);
  const selectedPassContextKeysRef = useRef<string[] | null>(null);
  const mainWrapperRef   = useRef<HTMLDivElement>(null);
  const presenceScrollRef = useRef<HTMLDivElement>(null);
  const subScrollRef     = useRef<HTMLDivElement>(null);
  const isSyncingRef     = useRef(false);
  const [subTableLayout, setSubTableLayout] = useState({ width: 0, inset: 0 });
  const [presenceBounds, setPresenceBounds] = useState({ left: 0, width: 0 });
  const isPrimaryScheduleSelection = !highlightedNeedId && !highlightedOrderId && !highlightedPersonId && !highlightedCandidateId && !highlightedCandidateBooking;
  const clearScheduleFocus = () => {
    setHighlightedNeedId(null);
    setHighlightedOrderId(null);
    setHighlightedPersonId(null);
    setHighlightedCandidateId(null);
    setHighlightedCandidateBooking(null);
    setHighlightedScheduleObject(null);
  };
  const selectScheduleObject = (personId: string, dateStr: string, target: EventTarget | null) => {
    const activityId = target instanceof HTMLElement ? target.closest<HTMLElement>('[data-activity-id]')?.dataset.activityId : undefined;
    clearScheduleFocus();
    setHighlightedScheduleObject({ personId, dateStr, activityId });
  };
  const focusPassForCandidates = useCallback((personId: string, dateStr: string) => {
    setHighlightedNeedId(null);
    setHighlightedOrderId(null);
    setHighlightedPersonId(null);
    setHighlightedCandidateId(null);
    setHighlightedCandidateBooking(null);
    setHighlightedScheduleObject({ personId, dateStr });
    setPassToReveal({ personId, dateStr });
  }, []);
  const selectResourceNeed = (need: ResourceNeed) => {
    setHighlightedNeedId(need.id);
    setHighlightedOrderId(null);
    setHighlightedPersonId(null);
    setHighlightedCandidateId(null);
    setHighlightedCandidateBooking(null);
    setHighlightedScheduleObject({ personId: need.personId, dateStr: need.dateStr });
  };
  const selectResourceOrder = (order: ResourceOrder) => {
    setHighlightedNeedId(null);
    setHighlightedOrderId(order.id);
    setHighlightedPersonId(null);
    setHighlightedCandidateId(null);
    setHighlightedCandidateBooking(null);
    setHighlightedScheduleObject({ personId: order.personId, dateStr: order.dateStr });
  };
  const selectOrderPerson = (order: ResourceOrder) => {
    setHighlightedNeedId(null);
    setHighlightedOrderId(null);
    setHighlightedPersonId(order.personId);
    setHighlightedCandidateId(null);
    setHighlightedCandidateBooking(null);
    setHighlightedScheduleObject({ personId: order.personId, dateStr: order.dateStr });
  };
  const selectSchedulePerson = (personId: string) => {
    clearScheduleFocus();
    setHighlightedPersonId(personId);
  };
  const selectCandidate = (candidateId: string) => {
    setHighlightedScheduleObject(null);
    setHighlightedNeedId(null);
    setHighlightedOrderId(null);
    setHighlightedPersonId(null);
    setHighlightedCandidateId(candidateId);
    setHighlightedCandidateBooking(null);
  };
  const selectCandidateBooking = (candidateId: string, booking: SubBookedShift) => {
    setHighlightedNeedId(null);
    setHighlightedOrderId(null);
    setHighlightedPersonId(null);
    setHighlightedCandidateId(null);
    setHighlightedCandidateBooking({ candidateId, dateStr: booking.dateStr });
    setHighlightedScheduleObject(booking.personId ? { personId: booking.personId, dateStr: booking.dateStr } : null);
  };

  // ── Scroll sync between main table and sub panel ──
  useEffect(() => {
    const main  = mainWrapperRef.current;
    const panel = subScrollRef.current;
    const presence = presenceScrollRef.current;
    if (!main || (!panel && !presence)) return;

    const updateTableLayout = () => {
      const mainTable = main.querySelector<HTMLTableElement>('.schema-table');
      if (mainTable && panel) {
        const width = Math.round(mainTable.getBoundingClientRect().width);
        const inset = Math.max(0, Math.round(main.getBoundingClientRect().left - panel.getBoundingClientRect().left));
        setSubTableLayout(current => current.width === width && current.inset === inset ? current : { width, inset });
      }
      if (presence) {
        const scheduleMain = main.closest('.schema-schedule-main') as HTMLElement | null;
        const bounds = scheduleMain?.getBoundingClientRect();
        if (bounds) {
          const next = { left: Math.round(bounds.left), width: Math.round(bounds.width) };
          setPresenceBounds(current => current.left === next.left && current.width === next.width ? current : next);
        }
      }
    };

    const syncMain = () => {
      if (isSyncingRef.current) return;
      isSyncingRef.current = true;
      if (panel) panel.scrollLeft = main.scrollLeft;
      if (presence) presence.scrollLeft = main.scrollLeft;
      requestAnimationFrame(() => { isSyncingRef.current = false; });
    };
    const syncPanel = () => {
      if (!panel || isSyncingRef.current) return;
      isSyncingRef.current = true;
      main.scrollLeft = panel.scrollLeft;
      requestAnimationFrame(() => { isSyncingRef.current = false; });
    };
    const syncPresence = () => {
      if (!presence || isSyncingRef.current) return;
      isSyncingRef.current = true;
      main.scrollLeft = presence.scrollLeft;
      if (panel) panel.scrollLeft = presence.scrollLeft;
      requestAnimationFrame(() => { isSyncingRef.current = false; });
    };

    main.addEventListener('scroll', syncMain);
    panel?.addEventListener('scroll', syncPanel);
    presence?.addEventListener('scroll', syncPresence);
    if (subPanelOpen && panel) panel.scrollLeft = main.scrollLeft;
    if (presence) presence.scrollLeft = main.scrollLeft;
    updateTableLayout();
    const resizeObserver = new ResizeObserver(updateTableLayout);
    resizeObserver.observe(main);
    if (panel) resizeObserver.observe(panel);
    if (presence) resizeObserver.observe(presence);
    const scheduleMain = main.closest('.schema-schedule-main');
    if (scheduleMain) resizeObserver.observe(scheduleMain);
    document.addEventListener('scroll', updateTableLayout, true);
    window.addEventListener('resize', updateTableLayout);

    return () => {
      main.removeEventListener('scroll', syncMain);
      panel?.removeEventListener('scroll', syncPanel);
      presence?.removeEventListener('scroll', syncPresence);
      document.removeEventListener('scroll', updateTableLayout, true);
      window.removeEventListener('resize', updateTableLayout);
      resizeObserver.disconnect();
    };
  }, [activeView, subPanelOpen]);

  useEffect(() => {
    if (!subPanelOpen || activeView !== 'schema' || (!hasActivityTimeline && !passToReveal)) return;
    let firstFrame = 0;
    let secondFrame = 0;
    firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        const table = mainWrapperRef.current;
        const scrollContainer = table?.closest('.main-content-wrapper') as HTMLElement | null;
        const passCell = passToReveal && table ? (Array.from(table.querySelectorAll('td[data-person-id][data-date-str]')) as HTMLTableCellElement[])
          .find(cell => cell.dataset.personId === passToReveal.personId && cell.dataset.dateStr === passToReveal.dateStr) : undefined;
        const target = passCell ?? table?.closest('.schema-page-wrapper')?.querySelector<HTMLElement>('.schema-schedule-toolbar') ?? table;
        if (!scrollContainer || !target) return;
        const containerBounds = scrollContainer.getBoundingClientRect();
        const targetBounds = target.getBoundingClientRect();
        const availableTop = containerBounds.top + 8;
        const panel = document.querySelector<HTMLElement>('.schema-sub-panel-open');
        const availableBottom = Math.min(window.innerHeight - (panel?.offsetHeight ?? 470), containerBounds.bottom) - 16;
        const correction = targetBounds.top < availableTop
          ? targetBounds.top - availableTop
          : targetBounds.bottom > availableBottom ? targetBounds.bottom - availableBottom : 0;
        if (correction) scrollContainer.scrollBy({ top: correction, behavior: 'smooth' });
        if (passCell && table) {
          const tableBounds = table.getBoundingClientRect();
          const visibleLeft = Math.min(tableBounds.left + EMPLOYEE_COLUMN_WIDTH + 8, tableBounds.right - 16);
          const visibleRight = tableBounds.right - 12;
          const horizontalCorrection = targetBounds.left < visibleLeft
            ? targetBounds.left - visibleLeft
            : targetBounds.right > visibleRight ? targetBounds.right - visibleRight : 0;
          if (horizontalCorrection) table.scrollBy({ left: horizontalCorrection, behavior: 'smooth' });
        }
      });
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [activeView, hasActivityTimeline, passToReveal, subPanelOpen]);

  // ── Capture right-click target before DX context menu fires ──
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      if (careOrganisation && selectedScheduleItemCount > 1 && e.target instanceof Element) {
        const selectedCell = e.target.closest<HTMLElement>('td[data-feedback-anchor^="schedule-cell:"], td.schema-person-schedule-cell');
        const selectedPerson = e.target.closest<HTMLElement>('td.schema-person-context-cell');
        const selectedCellKey = selectedCell?.dataset.personId && selectedCell.dataset.dateStr
          ? `${selectedCell.dataset.personId}|${selectedCell.dataset.dateStr}` : '';
        if ((selectedCellKey && selectedScheduleCellKeySet.has(selectedCellKey) && selectedSchedulePersonIds.length > 0)
          || (selectedPerson?.dataset.personId && selectedSchedulePersonIdSet.has(selectedPerson.dataset.personId))) {
          ctxRef.current = null;
          selectedPassContextKeysRef.current = null;
          return;
        }
      }
      selectedPassContextKeysRef.current = null;
      const el = (e.target as HTMLElement).closest('.schema-ctx-cell') as HTMLElement | null;
      if (el) {
        const selectedActivityElement = (e.target as HTMLElement).closest<HTMLElement>('[data-activity-id][data-activity-actionable="true"]');
        const selectedActivityId = selectedActivityElement?.dataset.activityId;
        const activityKind = selectedActivityElement?.dataset.activityKind as ActivityKind | undefined;
        const activity = selectedActivityId && activityKind && selectedActivityElement
          ? {
              id: selectedActivityId,
              employeeId: el.dataset.personId!,
              dateStr: el.dataset.dateStr!,
              kind: activityKind,
              label: selectedActivityElement.dataset.activityLabel ?? '',
              start: selectedActivityElement.dataset.activityStart ?? '',
              end: selectedActivityElement.dataset.activityEnd ?? '',
            }
          : undefined;
        ctxRef.current = {
          personId: el.dataset.personId!,
          dateStr:  el.dataset.dateStr!,
          type:     el.dataset.ctxType as ContextTargetType,
          activity,
          fromPersonDetail: Boolean(el.closest('[data-feedback-dialog-type="employee-detail"]')),
          fromPassDetail: Boolean(el.closest('[data-feedback-dialog-type="pass-detail"]')),
        };
        setHighlightedScheduleObject({
          personId: ctxRef.current.personId,
          dateStr: ctxRef.current.dateStr,
          activityId: activity?.id,
        });
        setHighlightedNeedId(null);
        setHighlightedOrderId(null);
        setHighlightedPersonId(null);
        setHighlightedCandidateId(null);
        setHighlightedCandidateBooking(null);
        const passKey = `${ctxRef.current.personId}|${ctxRef.current.dateStr}`;
        const remainingPass = remainingPasses.find(pass => pass.id === ctxRef.current?.personId && pass.dateStr === ctxRef.current?.dateStr);
        const linkedNeed = resourceNeeds.find(need => need.personId === ctxRef.current?.personId
          && (need.sourceDateStr ?? need.dateStr) === ctxRef.current?.dateStr && need.status !== 'Borttaget');
        const linkedOrder = resourceOrders.find(order => order.status !== 'Avbruten'
          && (order.id === `resource-order-${linkedNeed?.id}`
            || order.personId === ctxRef.current?.personId && order.dateStr === ctxRef.current?.dateStr));
        const isAssigned = fills.some(fill => `${fill.personId}|${fill.dateStr}` === passKey)
          || hasAssignedActivityForPass(activityFills, passKey)
          || Boolean(remainingPass?.assignedSubstituteId || linkedNeed?.assignedSubstituteId
            || linkedNeed?.status === 'Tillsatt' || linkedOrder?.acceptedSubstituteId || linkedOrder?.status === 'Tillsatt');
        let actions = getContextActions(ctxRef.current.type, resourceNeedPrototype, isAssigned, Boolean(remainingPass), careOrganisation);
        if (careOrganisation && RUNTIME_ABSENCE_SHIFTS[passKey]) {
          const noReplacement = noReplacementKeys.has(passKey);
          const decisionAction: ContextAction = noReplacement
            ? { id: 'clear-no-replacement', text: 'Ta bort Ersätt ej', icon: 'rotate-left' }
            : { id: 'mark-no-replacement', text: 'Ersätt ej', icon: 'user-slash', disabled: isAssigned,
              title: isAssigned ? 'Hantera tillsättningen innan passet markeras Ersätt ej'
                : 'Tar bort resursbehovet och avbryter en eventuell beställning' };
          actions = noReplacement ? [decisionAction, ...actions.filter(action => action.id === 'show-details')]
            : [...actions.filter(action => action.id !== 'create-absence'), decisionAction];
          const series = absenceSeriesKeys(ctxRef.current.personId, ctxRef.current.dateStr);
          if (series.length > 1) actions.push({ id: 'select-absence-series', text: `Markera hela frånvaroserien (${series.length})`, icon: 'layer-group' });
        }
        let cellActivities: ScheduleActivity[] = [];
        try {
          const parsedActivities: unknown = JSON.parse(el.dataset.activities ?? '[]');
          if (Array.isArray(parsedActivities)) cellActivities = parsedActivities as ScheduleActivity[];
        } catch {
          cellActivities = [];
        }
        if ((cellActivities.length > 1 || ctxRef.current.fromPassDetail && Boolean(activity)) && !isAssigned && !noReplacementKeys.has(passKey)) {
          const activityActions = cellActivities
            .filter(item => !ctxRef.current?.fromPassDetail || !activity || item.id === activity.id)
            .filter(item => !activityFills[item.id])
            .map(item => getActivityReplacementAction(item, careOrganisation ? 'care' : alwaysShowResourceNeeds ? 'hospital' : 'preschool'));
          const insertAfterFind = actions.findIndex(action => action.id === 'find-substitute') + 1;
          actions.splice(insertAfterFind || actions.length, 0, ...activityActions);
        }
        if (ctxRef.current.dateStr < TODAY_STR) {
          actions = actions.map(action => ({ ...action, disabled: action.id !== 'show-details' && action.id !== 'select-absence-series' }));
        }
        if (careOrganisation) actions = actions.filter(action => action.id === 'show-details' || action.id === 'select-absence-series'
          || (careCanAssess && ['primary', 'make-vacancy', 'create-absence', 'mark-no-replacement', 'clear-no-replacement'].includes(action.id))
          || ((careCanManage || careCanStaff) && action.id === 'order-resource')
          || (careCanStaff && ['find-substitute', 'find-activity-substitute', 'assign-direct'].includes(action.id)));
        if (ctxRef.current.fromPassDetail) actions = actions.filter(action => action.id !== 'show-details');
        if (careOrganisation && !ctxRef.current.fromPassDetail) {
          const clickedKey = `${ctxRef.current.personId}|${ctxRef.current.dateStr}`;
          const groupKeys = selectedScheduleCellKeySet.has(clickedKey) && selectedScheduleCellKeys.length > 1
            && selectedSchedulePersonIds.length === 0 ? [...selectedScheduleCellKeys] : null;
          if (groupKeys) {
            selectedPassContextKeysRef.current = groupKeys;
            const cells = groupKeys.map(key => {
              const divider = key.lastIndexOf('|');
              const personId = key.slice(0, divider);
              const dateStr = key.slice(divider + 1);
              const need = resourceNeeds.find(item => item.personId === personId
                && (item.sourceDateStr ?? item.dateStr) === dateStr && item.status !== 'Borttaget');
              const order = resourceOrders.find(item => item.status !== 'Avbruten'
                && (item.id === `resource-order-${need?.id}`
                  || item.personId === personId && item.dateStr === dateStr));
              return {
                key, personId, dateStr,
                unitId: CARE_STAFF_POSITION.get(personId)?.unitId,
                role: employees.find(employee => employee.id === personId)?.role,
                shift: getScheduleShift(personId, parseDate(dateStr), selectedPass),
                need, order,
                assigned: fills.some(fill => fill.personId === personId && fill.dateStr === dateStr)
                  || hasAssignedActivityForPass(activityFills, key)
                  || remainingPasses.some(pass => pass.id === personId && pass.dateStr === dateStr && pass.assignedSubstituteId)
                  || Boolean(need?.assignedSubstituteId || need?.status === 'Tillsatt'
                    || order?.acceptedSubstituteId || order?.status === 'Tillsatt'),
              };
            });
            const validPasses = cells.every(cell => cell.shift && cell.unitId && careAccessibleUnitIds.has(cell.unitId));
            const future = cells.every(cell => cell.dateStr >= TODAY_STR);
            const openNeeds = cells.every(cell => cell.need?.status === 'Öppet' && !cell.need.workflowStatus && !cell.order);
            const canCreate = careCanAssess && validPasses && future && cells.every(cell => !cell.need && !cell.order && !cell.assigned && !noReplacementKeys.has(cell.key));
            const canOrder = (careCanManage || careCanStaff) && validPasses && future && openNeeds;
            const canAssign = careCanStaff && validPasses && future && openNeeds && cells.every(cell => !cell.assigned);
            const seriesTargets = cells.map(cell => scheduleSeriesTarget(cell.personId, cell.dateStr));
            const canFind = careCanStaff && seriesTargets.every(Boolean) && seriesTargets.every(target => target?.unitId === seriesTargets[0]?.unitId && target?.role === seriesTargets[0]?.role);
            const allAbsences = cells.every(cell => Boolean(RUNTIME_ABSENCE_SHIFTS[cell.key]));
            const allNoReplacement = cells.every(cell => noReplacementKeys.has(cell.key));
            const noReplacementAction = allNoReplacement ? 'clear-no-replacement' : 'mark-no-replacement';
            const canSetNoReplacement = careCanAssess && allAbsences && future && (allNoReplacement || cells.every(cell => !noReplacementKeys.has(cell.key) && !cell.assigned));
            const expandedSeries = Array.from(new Set(cells.flatMap(cell => absenceSeriesKeys(cell.personId, cell.dateStr))));
            actions = actions.map(action => {
              let disabled = action.disabled;
              let title = action.title;
              switch (action.id) {
                case 'find-substitute': disabled = !canFind; break;
                case 'find-activity-substitute': disabled = true; title = 'Välj ett pass för aktivitetsspecifik ersättning.'; break;
                case 'order-resource': disabled = !canOrder; break;
                case 'assign-direct': disabled = !canAssign; break;
                case 'make-vacancy':
                case 'primary': disabled = !canCreate; break;
                case 'show-details': disabled = true; title = 'Välj ett pass för att visa dess detaljer.'; break;
                case 'mark-no-replacement':
                case 'clear-no-replacement': disabled = !canSetNoReplacement || action.id !== noReplacementAction; break;
                case 'select-absence-series': disabled = !allAbsences || expandedSeries.length <= cells.length; break;
                default: disabled = true;
              }
              const text = action.id === 'mark-no-replacement' ? `Ersätt ej för ${cells.length} frånvaropass`
                : action.id === 'clear-no-replacement' ? `Ta bort Ersätt ej för ${cells.length} pass` : action.text;
              return { ...action, disabled, title, text };
            });
            if (allAbsences && expandedSeries.length > 1 && !actions.some(action => action.id === 'select-absence-series')) {
              actions.push({ id: 'select-absence-series', text: `Markera hela frånvaroserien (${expandedSeries.length})`, icon: 'layer-group', disabled: expandedSeries.length <= cells.length });
            }
          }
          actions.push({ id: 'comment-selection', text: 'Kommentera', icon: 'comment', beginGroup: true });
        }
        setContextActions(actions);
      } else {
        ctxRef.current = null;
      }
    };
    document.addEventListener('contextmenu', onCtx, true);
    return () => document.removeEventListener('contextmenu', onCtx, true);
  }, [activityFills, alwaysShowResourceNeeds, careAccessibleUnitIds, careCanAssess, careCanManage, careCanStaff, careOrganisation, fills, noReplacementKeys, remainingPasses, resourceNeedPrototype, resourceNeeds, resourceOrders,
    selectedPass, selectedScheduleCellKeySet, selectedScheduleCellKeys, selectedScheduleItemCount, selectedSchedulePersonIds, selectedSchedulePersonIdSet]);

  // ── Employees ──
  const employees = useMemo<ScheduleEmployee[]>(() =>
    careOrganisation ? CARE_PEOPLE.filter(person => !person.poolKind).map(person => {
      const unit = CARE_UNIT_BY_ID.get(person.unitId)!;
      return { id: person.id, name: person.name, role: person.role,
        organisation: `${unit.name}, ${CARE_REGION_LABELS.get(unit.region)}, Omsorgsförvaltningen`,
        department: unit.name, team: unit.kind, teamId: unit.id, unitId: unit.id,
        service: unit.service, region: unit.region, fmgGroup: unit.kind };
    }) : persons.map((p, index) => {
      const emp = getActiveEmployment(p.id) ?? p.employments[0];
      const departmentIndex = selectedOrganisation === 'clinic' ? Math.floor(index / 10) : Math.floor(index / 5);
      const teamIndex = selectedOrganisation === 'clinic' ? Math.floor((index % 10) / 5) : 0;
      const clinicDepartment = ORGANISATION.departments[departmentIndex];
      const preschoolIndex = Math.floor(departmentIndex / 2);
      const schoolDepartment = SCHOOL_ORGANISATION.preschools[preschoolIndex]?.departments[departmentIndex % 2];
      const departmentLabel = selectedOrganisation === 'clinic' ? clinicDepartment?.label : schoolDepartment;
      const organisationLabel = selectedOrganisation === 'clinic'
        ? ORGANISATION.clinic.label
        : SCHOOL_ORGANISATION.preschools[preschoolIndex]?.label ?? SCHOOL_ORGANISATION.label;
      const hospitalDepartment = HOSPITAL_ORGANISATION.departments[Math.floor(index / 10) % HOSPITAL_ORGANISATION.departments.length];
      const hospitalTeamIndex = Math.floor((index % 10) / 5);
      const hospitalTeam = HOSPITAL_ORGANISATION.teams[hospitalTeamIndex];
      const hospitalTeamId = `${hospitalDepartment.id}-team-${hospitalTeamIndex + 1}`;
      return {
        id:         p.id,
        name:       fullName(p),
        role:       (alwaysShowResourceNeeds ? HOSPITAL_ROLES[index % HOSPITAL_ROLES.length] : selectedOrganisation === 'clinic' ? CARE_ROLES[index] : PRESCHOOL_ROLES[index]) ?? emp?.position.title ?? '—',
        // Keep the displayed workplace aligned with the organisation tree below.
        // The seed data contains legacy HR/test departments that should not be
        // shown as the employee's current workplace in this prototype.
        organisation: alwaysShowResourceNeeds
          ? `${hospitalTeam}, ${hospitalDepartment.label}, ${HOSPITAL_ORGANISATION.label}`
          : selectedOrganisation === 'clinic'
          ? `Team ${teamIndex + 1}, ${departmentLabel}, ${ORGANISATION.clinic.label}`
          : `${departmentLabel}, ${organisationLabel}`,
        department: alwaysShowResourceNeeds ? hospitalDepartment.label : departmentLabel ?? emp?.organization.department ?? '—',
        ...(alwaysShowResourceNeeds ? { team: hospitalTeam, teamId: hospitalTeamId } : {}),
        fmgGroup:   emp?.fmgGroup ?? '—',
      };
    }),
  [alwaysShowResourceNeeds, careOrganisation, selectedOrganisation]);

  const getScheduleShift = useCallback((personId: string, date: Date, passFilter: string): Shift | null => {
    if (careOrganisation) {
      const key = `${personId}|${toDateStr(date)}`;
      const override = RUNTIME_SHIFT_OVERRIDES[key];
      const shift = override ?? getCareScheduleShift(personId, date);
      if (!shift || (passFilter !== 'alla' && shift.type !== PASS_TO_SHIFT[passFilter])) return null;
      return shift;
    }
    if (alwaysShowResourceNeeds) {
      const key = `${personId}|${toDateStr(date)}`;
      if (RUNTIME_ABSENCE_SHIFTS[key] || RUNTIME_SHIFT_OVERRIDES[key]) return getCellShift(personId, date, passFilter);
      const employeeIndex = employees.findIndex(employee => employee.id === personId);
      if (employeeIndex < 0) return null;
      const weekday = dayIdx(date);
      const restStart = (employeeIndex * 3) % 7;
      if (weekday === restStart || weekday === (restStart + 1) % 7) return null;
      const shiftTypes: ShiftType[] = ['morning', 'day', 'evening', 'night'];
      const shiftType = shiftTypes[employeeIndex % shiftTypes.length];
      if (passFilter !== 'alla' && shiftType !== PASS_TO_SHIFT[passFilter]) return null;
      return { type: shiftType, ...SHIFT_DEFS[shiftType] };
    }
    if (isSchoolScenario(selectedOrganisation)) {
      if (isWknd(date) || (passFilter !== 'alla' && PASS_TO_SHIFT[passFilter] !== 'day')) return null;
      if (selectedOrganisation === 'schoolTimeline') {
        return getPreschoolDayPattern(persons.findIndex(person => person.id === personId), date)?.shift ?? null;
      }
      return { type: 'day', start: '07:00', end: '17:00' };
    }
    return getCellShift(personId, date, passFilter);
  }, [alwaysShowResourceNeeds, careOrganisation, employees, persons, selectedOrganisation]);
  const scheduleSeriesTarget = (personId: string, dateStr: string): PassSeriesTarget | null => {
    if (!careOrganisation || dateStr < TODAY_STR) return null;
    const person = employees.find(item => item.id === personId);
    const unitId = CARE_STAFF_POSITION.get(personId)?.unitId;
    const shift = getScheduleShift(personId, parseDate(dateStr), selectedPass);
    const key = `${personId}|${dateStr}`;
    if (noReplacementKeys.has(key)) return null;
    const need = resourceNeeds.find(item => item.personId === personId && item.dateStr === dateStr && item.status !== 'Borttaget');
    if (!person || !unitId || !shift || !careAccessibleUnitIds.has(unitId)
      || fills.some(fill => fill.personId === personId && fill.dateStr === dateStr)
      || !((need?.status === 'Öppet' && !need.workflowStatus) || RUNTIME_ABSENCE_SHIFTS[key] || vacancyKeys.includes(key))
      || resourceOrders.some(order => order.personId === personId && order.dateStr === dateStr && order.status !== 'Avbruten')) return null;
    return { personId, personName: person.name, role: person.role, unitId, dateStr,
      shift: getAbsenceStaffingShift(personId, dateStr, shift),
      needId: need?.id, source: need?.source ?? (RUNTIME_ABSENCE_SHIFTS[key] ? 'frånvaro' : careOrganisation ? 'pass' : 'vakans'),
      reason: need?.reason ?? RUNTIME_ABSENCE_REASONS[key] };
  };
  const handleScheduleCellClick = (event: React.MouseEvent, personId: string, dateStr: string) => {
    if (!careOrganisation) { selectScheduleObject(personId, dateStr, event.target); return; }
    setScheduleSelectionMenu(null);
    const key = `${personId}|${dateStr}`;
    const additive = event.ctrlKey || event.metaKey;
    const anchor = scheduleSelectionAnchorRef.current;
    if (event.shiftKey && anchor?.kind === 'cell') {
      const visiblePersonIds = scheduleRows.flatMap(row => row.type === 'employee' ? [row.employee.id] : []);
      const visibleDates = columns.map(column => toDateStr(column.date));
      const firstRow = visiblePersonIds.indexOf(anchor.personId);
      const lastRow = visiblePersonIds.indexOf(personId);
      const firstColumn = visibleDates.indexOf(anchor.dateStr);
      const lastColumn = visibleDates.indexOf(dateStr);
      if (firstRow >= 0 && lastRow >= 0 && firstColumn >= 0 && lastColumn >= 0) {
        const range = visiblePersonIds.slice(Math.min(firstRow, lastRow), Math.max(firstRow, lastRow) + 1)
          .flatMap(id => visibleDates.slice(Math.min(firstColumn, lastColumn), Math.max(firstColumn, lastColumn) + 1)
            .map(date => `${id}|${date}`));
        setSelectedScheduleCellKeys(current => additive ? Array.from(new Set([...current, ...range])) : range);
        if (!additive) setSelectedSchedulePersonIds([]);
        clearScheduleFocus();
        event.preventDefault();
        return;
      }
      if (anchor.personId === personId && firstRow >= 0 && lastRow >= 0) {
        const firstDate = anchor.dateStr < dateStr ? anchor.dateStr : dateStr;
        const lastDate = anchor.dateStr < dateStr ? dateStr : anchor.dateStr;
        const range: string[] = [];
        for (let day = parseDate(firstDate); toDateStr(day) <= lastDate && range.length < 366; day = addDays(day, 1)) {
          range.push(`${personId}|${toDateStr(day)}`);
        }
        setSelectedScheduleCellKeys(current => additive ? Array.from(new Set([...current, ...range])) : range);
        if (!additive) setSelectedSchedulePersonIds([]);
        clearScheduleFocus();
        event.preventDefault();
        return;
      }
    }
    scheduleSelectionAnchorRef.current = { kind: 'cell', personId, dateStr };
    if (additive) {
      setSelectedScheduleCellKeys(current => current.includes(key) ? current.filter(item => item !== key) : [...current, key]);
      clearScheduleFocus();
    } else {
      setSelectedScheduleCellKeys([key]);
      setSelectedSchedulePersonIds([]);
      selectScheduleObject(personId, dateStr, event.target);
    }
  };
  const handleSchedulePersonClick = (event: React.MouseEvent, personId: string) => {
    if (!careOrganisation) { selectSchedulePerson(personId); return; }
    setScheduleSelectionMenu(null);
    const additive = event.ctrlKey || event.metaKey;
    const anchor = scheduleSelectionAnchorRef.current;
    if (event.shiftKey && anchor?.kind === 'person') {
      const visiblePersonIds = scheduleRows.flatMap(row => row.type === 'employee' ? [row.employee.id] : []);
      const first = visiblePersonIds.indexOf(anchor.personId);
      const last = visiblePersonIds.indexOf(personId);
      if (first >= 0 && last >= 0) {
        const range = visiblePersonIds.slice(Math.min(first, last), Math.max(first, last) + 1);
        setSelectedSchedulePersonIds(current => additive ? Array.from(new Set([...current, ...range])) : range);
        if (!additive) setSelectedScheduleCellKeys([]);
        clearScheduleFocus();
        event.preventDefault();
        return;
      }
    }
    scheduleSelectionAnchorRef.current = { kind: 'person', personId };
    if (additive) {
      setSelectedSchedulePersonIds(current => current.includes(personId) ? current.filter(id => id !== personId) : [...current, personId]);
      clearScheduleFocus();
    } else {
      setSelectedSchedulePersonIds([personId]);
      setSelectedScheduleCellKeys([]);
      selectSchedulePerson(personId);
    }
  };
  const clearScheduleSelection = () => {
    setSelectedScheduleCellKeys([]);
    setSelectedSchedulePersonIds([]);
    scheduleSelectionAnchorRef.current = null;
    setScheduleSelectionMenu(null);
    clearScheduleFocus();
  };
  const handleScheduleContextMenuCapture = (event: React.MouseEvent<HTMLTableElement>, fromPersonDetail = false) => {
    if (!careOrganisation || !(event.target instanceof Element)) return;
    const cell = event.target.closest<HTMLElement>('td[data-feedback-anchor^="schedule-cell:"], td.schema-person-schedule-cell');
    const person = event.target.closest<HTMLElement>('td.schema-person-context-cell');
    const cellKey = cell?.dataset.personId && cell.dataset.dateStr ? `${cell.dataset.personId}|${cell.dataset.dateStr}` : '';
    const personId = person?.dataset.personId ?? '';
    if (!cellKey && !personId) return;
    const clickedSelected = cellKey ? selectedScheduleCellKeySet.has(cellKey) : selectedSchedulePersonIdSet.has(personId);
    if (selectedScheduleItemCount > 1 && clickedSelected && (!cellKey || selectedSchedulePersonIds.length > 0)) {
      event.preventDefault();
      event.stopPropagation();
      setScheduleSelectionMenu({
        x: Math.max(8, Math.min(event.clientX, window.innerWidth - 290)),
        y: Math.max(8, Math.min(event.clientY, window.innerHeight - 360)),
        cellKeys: [...selectedScheduleCellKeys], personIds: [...selectedSchedulePersonIds],
        fromPersonDetail,
      });
      return;
    }
    setScheduleSelectionMenu(null);
    if (!clickedSelected) {
      setSelectedScheduleCellKeys(cellKey ? [cellKey] : []);
      setSelectedSchedulePersonIds(personId ? [personId] : []);
      scheduleSelectionAnchorRef.current = cellKey
        ? { kind: 'cell', personId: cell!.dataset.personId!, dateStr: cell!.dataset.dateStr! }
        : { kind: 'person', personId };
    }
  };
  const getCellActivities = useCallback((personId: string, date: Date) => {
    if (alwaysShowResourceNeeds) {
      const shift = getScheduleShift(personId, date, 'alla');
      return shift ? getHospitalActivities(personId, date, shift, careOrganisation ? CARE_ACTIVITY_TYPES : HOSPITAL_ACTIVITY_TYPES) : [];
    }
    if (!isActivityTimelineScenario) return [];
    return getPreschoolActivities(personId, persons.findIndex(person => person.id === personId), date);
  }, [alwaysShowResourceNeeds, careOrganisation, getScheduleShift, isActivityTimelineScenario, persons]);
  useEffect(() => {
    if (!resourceNeedPrototype || careOrganisation) return;
    const seededNeedEntries = Object.entries(RUNTIME_ABSENCE_REASONS)
      .filter(([key]) => INITIAL_RESOURCE_NEED_KEYS.has(key));
    const seededNeedKeys = seededNeedEntries.map(([key]) => key);
    const replacedNeedKeys = new Set(REPLACED_PAST_PRESCHOOL_ABSENCE_KEYS);
    const replacedNeedIds = new Set(REPLACED_PAST_PRESCHOOL_ABSENCE_KEYS.map(key => `resource-need-${key}`));
    setVacancyKeys(current => Array.from(new Set([
      ...current.filter(key => !replacedNeedKeys.has(key)),
      ...seededNeedKeys,
    ])));
    const seededNeeds = seededNeedEntries
      .map(([key, reason]) => {
        const [personId, dateStr] = key.split('|');
        const employee = employees.find(item => item.id === personId);
        const shift = getScheduleShift(personId, parseDate(dateStr), 'alla');
        if (!employee || !shift) return null;
        return {
          id: `resource-need-${key}`,
          personId,
          personName: employee.name,
          role: employee.role,
          dateStr,
          shift,
          activities: getCellActivities(personId, parseDate(dateStr)),
          reason,
          source: 'frånvaro' as const,
          status: 'Öppet' as const,
          createdBy: 'Systemet',
          handledBy: 'Lena Sjöberg',
        };
      })
      .filter(Boolean) as ResourceNeed[];
    setResourceNeeds(current => {
      const next = new Map<string, ResourceNeed>();
      current.filter(need => !replacedNeedIds.has(need.id)).forEach(need => next.set(need.id, need));
      seededNeeds.forEach(need => { if (!next.has(need.id)) next.set(need.id, need); });
      return [...next.values()];
    });
    setResourceNeedActivities(current => {
      let changed = false;
      const next = { ...current };
      seededNeeds.forEach(need => {
        if (next[need.id]) return;
        next[need.id] = [{
          id: Date.now() + Math.floor(Math.random() * 1000),
          type: 'system', author: 'Systemet', initials: 'S', time: 'Vid registrering',
          text: 'Resursbehov registrerades', detail: `${need.personName} · ${need.dateStr} · ${need.shift.start}–${need.shift.end} · ${need.reason ?? 'Frånvaro'}`,
        }];
        changed = true;
      });
      return changed ? next : current;
    });
  }, [careOrganisation, employees, getCellActivities, getScheduleShift, resourceNeedPrototype]);



  const columns  = useMemo(() => getColumns(viewStart, period).filter(column =>
    alwaysShowResourceNeeds || !isSchoolScenario(selectedOrganisation)
      || period === 'ar'
      || period === 'vecka'
      || period === 'sjuDagar'
      || !isWknd(column.date),
  ), [alwaysShowResourceNeeds, viewStart, period, selectedOrganisation]);
  const periodDates = useMemo(() => new Set(getPeriodDates(viewStart, period, columns).map(toDateStr)), [viewStart, period, columns]);
  useEffect(() => {
    if (alwaysShowResourceNeeds || !isSchoolScenario(selectedOrganisation) || period !== 'dag' || !isWknd(viewStart)) return;
    setViewStart(current => addDays(current, current.getDay() === 6 ? 2 : 1));
  }, [alwaysShowResourceNeeds, period, selectedOrganisation, viewStart]);
  const viewType = useMemo(() => getViewType(period),            [period]);
  const pLabel   = useMemo(() => {
    if (period === 'sjuDagar' || period === 'femDagar') {
      const first = columns[0]?.date ?? viewStart;
      const last = columns[columns.length - 1]?.date ?? first;
      return `${fmtMid(first)} – ${fmtLong(last)}`;
    }
    if (isSchoolScenario(selectedOrganisation) && period === 'period') {
      return `${fmtMid(viewStart)} – ${fmtLong(addDays(viewStart, 4))}`;
    }
    return periodLabel(viewStart, period);
  }, [columns, viewStart, period, selectedOrganisation]);
  const viewColumnWidth = hasActivityTimeline && viewType === 'month-columns' ? 130 : VIEW_COLUMN_WIDTH[viewType];
  const scheduleTableMinWidth = EMPLOYEE_COLUMN_WIDTH + viewColumnWidth * columns.length;
  const scenarioSubstituteCandidates = useMemo(() => careOrganisation ? CARE_SUBSTITUTE_CANDIDATES.map(candidate => ({
    ...candidate, competencies: getEmployeeCompetencies(candidate.role),
  })) : alwaysShowResourceNeeds
    ? SUBSTITUTE_CANDIDATES.map(candidate => ({
        ...candidate,
        competencies: [...new Set([
          ...getEmployeeCompetencies(candidate.role),
          'Patientsäkerhet',
          ...(candidate.competencies ?? SUB_DETAILS[candidate.id]?.competencies ?? []),
        ])],
      }))
    : isSchoolScenario(selectedOrganisation)
      ? SUBSTITUTE_CANDIDATES.map(candidate => ({ ...candidate, ...PRESCHOOL_SUBSTITUTE_PROFILES[candidate.id] }))
      : SUBSTITUTE_CANDIDATES.map(candidate => SUB_DETAILS[candidate.id] ? candidate : ({
          ...candidate,
          competencies: candidate.role === 'Sjuksköterska'
            ? ['Omvårdnad', 'Läkemedelshantering', 'Dokumentation']
            : ['Basal omvårdnad', 'Förflyttning', 'Dokumentation'],
        })),
  [alwaysShowResourceNeeds, careOrganisation, selectedOrganisation]);
  const internalSubstituteCandidates = useMemo<SubstituteCandidate[]>(() => isActivityTimelineScenario
    ? employees.map((employee, index) => {
        const isPoolEmployee = POOL_PERSON_INDICES.has(index);
        const role = PRESCHOOL_ROLES[index] ?? employee.role;
        return {
          id: internalCandidateId(employee.id),
          name: employee.name,
          role,
          category: isPoolEmployee ? 'Samverkanspass' : 'Tillgänglig medarbetare',
          costLevel: isPoolEmployee ? 'Gratis' : 'Kostnadsnivå 2',
          competencies: isPoolEmployee ? ['Pool i verksamheten', 'Barnsäkerhet'] : ['Barnsäkerhet', 'Första hjälpen'],
        };
      })
    : [], [employees, isActivityTimelineScenario]);
  const panelCandidates = useMemo(() => [...scenarioSubstituteCandidates, ...internalSubstituteCandidates], [internalSubstituteCandidates, scenarioSubstituteCandidates]);
  const candidateTargetCompetencies = useMemo(() => {
    if (!alwaysShowResourceNeeds || !subPanelState) return [];
    if (!isActivityTimelineScenario) {
      const employee = employees.find(item => item.id === subPanelState.personId);
      return employee ? [...new Set([...getEmployeeCompetencies(employee.role), 'Patientsäkerhet'])] : [];
    }
    const activities = getCellActivities(subPanelState.personId, parseDate(subPanelState.dateStr));
    const targetActivity = subPanelState.targetActivityId
      ? activities.find(activity => activity.id === subPanelState.targetActivityId)
      : undefined;
    const relevantActivities = targetActivity ? [targetActivity] : activities;
    const competencyByActivity: Record<ActivityKind, string[]> = {
      pedagogical: ['Lek och lärande', 'Lpfö 18', 'Pedagogisk dokumentation'],
      outdoors: ['Utevistelse', 'Barnsäkerhet', 'Första hjälpen'],
      meals: ['Måltider', 'Barnsäkerhet'],
      rest: ['NPF-stöd', 'Barnsäkerhet'],
    };
    return [...new Set(relevantActivities.flatMap(activity => competencyByActivity[activity.kind]))];
  }, [alwaysShowResourceNeeds, employees, getCellActivities, isActivityTimelineScenario, subPanelState]);
  const candidatePanelTargetUnitId = useMemo(() => {
    if (!alwaysShowResourceNeeds || !subPanelState) return undefined;
    if (careOrganisation) return subPanelState.targetUnit
      || employees.find(employee => employee.id === subPanelState.personId)?.unitId;
    const unitFromState = HOSPITAL_ORGANISATION.departments.find(department =>
      department.id === subPanelState.targetUnit || department.label === subPanelState.targetUnit,
    );
    if (unitFromState) return unitFromState.id;
    const targetEmployee = employees.find(employee => employee.id === subPanelState.personId);
    return HOSPITAL_ORGANISATION.departments.find(department => department.label === targetEmployee?.department)?.id;
  }, [alwaysShowResourceNeeds, careOrganisation, employees, subPanelState]);
  const scenarioCandidateAvailabilityOverrides = useMemo<SubstituteAvailabilityOverrides>(() => {
    if (!isSchoolScenario(selectedOrganisation)) return {};
    const overrides: SubstituteAvailabilityOverrides = {};
    scenarioSubstituteCandidates.forEach(candidate => columns.forEach(column => {
      const dateStr = toDateStr(column.date);
      const key = substituteAvailabilityKey(candidate.id, dateStr);
      overrides[key] = isWknd(column.date) ? null : { startH: 7, startM: 0, endH: 17, endM: 0 };
    }));
    return overrides;
  }, [columns, scenarioSubstituteCandidates, selectedOrganisation]);
  const internalAvailabilityOverrides = useMemo<SubstituteAvailabilityOverrides>(() => {
    if (!isActivityTimelineScenario) return {};
    const overrides: SubstituteAvailabilityOverrides = {};
    employees.forEach((employee, index) => {
      const candidateId = internalCandidateId(employee.id);
      columns.forEach(column => {
        const dateStr = toDateStr(column.date);
        const hasPoolDutyToday = !isWknd(column.date) && hasPoolDuty(index, column.date);
        const isBookedBySchedule = Boolean(getScheduleShift(employee.id, column.date, 'alla')) && !hasPoolDutyToday;
        const isAssigned = fills.some(fill => fill.substituteId === candidateId && fill.dateStr === dateStr)
          || Object.values(activityFills).some(fill => fill.substituteId === candidateId && fill.dateStr === dateStr)
          || remainingPasses.some(pass => pass.assignedSubstituteId === candidateId && pass.dateStr === dateStr);
        const isAvailable = !isBookedBySchedule && !isAssigned
          && (hasPoolDutyToday || isSelfAvailablePreschoolEmployee(index, column.date));
        overrides[substituteAvailabilityKey(candidateId, dateStr)] = isAvailable
          ? { startH: 7, startM: 0, endH: 17, endM: 0 }
          : null;
      });
    });
    return overrides;
  }, [activityFills, columns, employees, fills, getScheduleShift, isActivityTimelineScenario, remainingPasses]);
  const effectiveAvailabilityOverrides = useMemo<SubstituteAvailabilityOverrides>(() => {
    const overrides = { ...scenarioCandidateAvailabilityOverrides, ...internalAvailabilityOverrides, ...substituteAvailabilityOverrides };
    if (isActivityTimelineScenario) {
      const newlyAssigned = [
        ...fills.filter(fill => fill.substituteId).map(fill => ({
          candidateId: fill.substituteId,
          dateStr: fill.dateStr,
        })),
        ...Object.values(activityFills).map(fill => ({ candidateId: fill.substituteId, dateStr: fill.dateStr })),
        ...remainingPasses.filter(pass => pass.assignedSubstituteId).map(pass => ({ candidateId: pass.assignedSubstituteId!, dateStr: pass.dateStr })),
      ];
      newlyAssigned.forEach(({ candidateId, dateStr }) => {
        if (candidateId) overrides[substituteAvailabilityKey(candidateId, dateStr)] = null;
      });
      employees.forEach(employee => {
        const candidateId = internalCandidateId(employee.id);
        columns.forEach(column => {
          const dateStr = toDateStr(column.date);
          const employeeIndex = employees.findIndex(item => item.id === employee.id);
          const isBookedBySchedule = Boolean(getScheduleShift(employee.id, column.date, 'alla')) && !hasPoolDuty(employeeIndex, column.date);
          const isAssigned = fills.some(fill => fill.substituteId === candidateId && fill.dateStr === dateStr)
            || Object.values(activityFills).some(fill => fill.substituteId === candidateId && fill.dateStr === dateStr);
          if (isBookedBySchedule || isAssigned) overrides[substituteAvailabilityKey(candidateId, dateStr)] = null;
        });
      });
    }
    return overrides;
  }, [activityFills, columns, employees, fills, getScheduleShift, internalAvailabilityOverrides, isActivityTimelineScenario, remainingPasses, scenarioCandidateAvailabilityOverrides, substituteAvailabilityOverrides]);
  const candidateBookings = useMemo<Record<string, SubBookedShift[]>>(() => {
    const bookings: Record<string, SubBookedShift[]> = Object.fromEntries(
      Object.entries(SUB_BOOKED_SHIFTS).map(([candidateId, shifts]) => [candidateId, [...shifts]]),
    );
    const linkBookingToSchedule = (candidateId: string, booking: SubBookedShift): SubBookedShift => {
      if (booking.personId) return booking;
      const date = parseDate(booking.dateStr);
      const scheduledEmployees = employees.flatMap(employee => {
        const shift = getScheduleShift(employee.id, date, 'alla');
        return shift ? [{ employee, shift }] : [];
      });
      const matched = scheduledEmployees.find(item => item.shift.start === booking.start && item.shift.end === booking.end)
        ?? scheduledEmployees[(Number(candidateId.match(/\d+/)?.[0] ?? 1) - 1) % Math.max(scheduledEmployees.length, 1)];
      if (!matched) return booking;
      return {
        ...booking,
        personId: matched.employee.id,
        start: matched.shift.start,
        end: matched.shift.end,
        activities: booking.activities?.length ? booking.activities : getCellActivities(matched.employee.id, date),
      };
    };
    const linkUnmappedBookings = () => {
      Object.entries(bookings).forEach(([candidateId, shifts]) => {
        bookings[candidateId] = shifts.map(booking => linkBookingToSchedule(candidateId, booking));
      });
    };
    const addBooking = (candidateId: string | undefined, booking: SubBookedShift) => {
      if (!candidateId) return;
      const candidateBookings = bookings[candidateId] ?? (bookings[candidateId] = []);
      const existingIndex = candidateBookings.findIndex(existing =>
        existing.dateStr === booking.dateStr && existing.start === booking.start && existing.end === booking.end,
      );
      if (existingIndex >= 0) {
        const existing = candidateBookings[existingIndex];
        if ((!existing.activities || existing.activities.length === 0) && booking.activities?.length) {
          candidateBookings[existingIndex] = { ...existing, personId: existing.personId ?? booking.personId, activities: booking.activities };
        } else if (!existing.personId && booking.personId) {
          candidateBookings[existingIndex] = { ...existing, personId: booking.personId };
        }
        return;
      }
      candidateBookings.push(booking);
    };

    if (alwaysShowResourceNeeds) {
      const yesterday = toDateStr(addDays(parseDate(TODAY_STR), -1));
      addBooking('sub2', { dateStr: yesterday, start: '14:30', end: '22:30' });
      addBooking('sub5', { dateStr: yesterday, start: '22:00', end: '06:00' });
      fills.forEach(fill => {
        const shift = fill.shift ?? getScheduleShift(fill.personId, parseDate(fill.dateStr), 'alla');
        if (!shift || !fill.substituteId) return;
        addBooking(fill.substituteId, {
          dateStr: fill.dateStr,
          start: shift.start,
          end: shift.end,
          personId: fill.personId,
          activities: getCellActivities(fill.personId, parseDate(fill.dateStr)),
        });
      });
      resourceNeeds.forEach(need => {
        if (need.status !== 'Tillsatt' && need.workflowStatus !== 'Tillsatt') return;
        addBooking(need.assignedSubstituteId, {
          dateStr: need.dateStr,
          start: need.shift.start,
          end: need.shift.end,
          personId: need.personId,
          activities: need.activities ?? getCellActivities(need.personId, parseDate(need.dateStr)),
        });
      });
      resourceOrders.forEach(order => {
        if (order.status !== 'Tillsatt' || !order.acceptedSubstituteId) return;
        const linkedNeed = order.id.startsWith('resource-order-')
          ? resourceNeeds.find(need => need.id === order.id.slice('resource-order-'.length))
          : undefined;
        addBooking(order.acceptedSubstituteId, {
          dateStr: order.dateStr,
          start: order.shift.start,
          end: order.shift.end,
          personId: order.personId,
          activities: linkedNeed?.activities ?? getCellActivities(order.personId, parseDate(order.dateStr)),
        });
      });
      Object.values(activityFills).forEach(fill => {
        const activity = employees
          .flatMap(employee => getCellActivities(employee.id, parseDate(fill.dateStr)))
          .find(item => item.id === fill.activityId);
        if (!activity) return;
        addBooking(fill.substituteId, {
          dateStr: fill.dateStr,
          start: fill.shift.start,
          end: fill.shift.end,
          personId: employees.find(employee => getCellActivities(employee.id, parseDate(fill.dateStr)).some(item => item.id === fill.activityId))?.id,
          activities: [activity],
        });
      });
      remainingPasses.forEach(pass => {
        if (!pass.assignedSubstituteId) return;
        addBooking(pass.assignedSubstituteId, {
          dateStr: pass.dateStr,
          start: pass.shift.start,
          end: pass.shift.end,
          personId: pass.id,
          activities: pass.activities,
        });
      });
      linkUnmappedBookings();
      if (careOrganisation && columns.length > 0) {
        const visibleDates = [addDays(columns[0].date, -1), ...columns.map(column => column.date)];
        CARE_SUBSTITUTE_CANDIDATES.forEach(candidate => visibleDates.forEach(date => {
          const booking = getCareDemoBooking(candidate.id, date);
          if (booking && !(bookings[candidate.id] ?? []).some(existing => existing.dateStr === booking.dateStr)) {
            addBooking(candidate.id, booking);
          }
        }));
      }
      return bookings;
    }
    if (!isActivityTimelineScenario) {
      linkUnmappedBookings();
      return bookings;
    }
    employees.forEach((employee, employeeIndex) => {
      const candidateId = internalCandidateId(employee.id);
      const scheduled = columns.flatMap(column => {
        if (!isWknd(column.date) && hasPoolDuty(employeeIndex, column.date)) return [];
        const shift = getScheduleShift(employee.id, column.date, 'alla');
        return shift ? [{
          dateStr: toDateStr(column.date),
          start: shift.start,
          end: shift.end,
          personId: employee.id,
          activities: getCellActivities(employee.id, column.date),
        }] : [];
      });
      bookings[candidateId] = scheduled;
    });
    fills.forEach(fill => {
      const candidateId = fill.substituteId;
      const shift = fill.shift ?? getScheduleShift(fill.personId, parseDate(fill.dateStr), 'alla');
      if (!candidateId || !shift) return;
      addBooking(candidateId, {
        dateStr: fill.dateStr,
        start: shift.start,
        end: shift.end,
        personId: fill.personId,
        activities: getCellActivities(fill.personId, parseDate(fill.dateStr)),
      });
    });
    Object.values(activityFills).forEach(fill => {
      const activity = employees
        .flatMap(employee => getCellActivities(employee.id, parseDate(fill.dateStr)))
        .find(item => item.id === fill.activityId);
      addBooking(fill.substituteId, {
        dateStr: fill.dateStr,
        start: fill.shift.start,
        end: fill.shift.end,
        personId: employees.find(employee => getCellActivities(employee.id, parseDate(fill.dateStr)).some(item => item.id === fill.activityId))?.id,
        activities: activity ? [activity] : undefined,
      });
    });
    remainingPasses.forEach(pass => {
      if (!pass.assignedSubstituteId) return;
      addBooking(pass.assignedSubstituteId, {
        dateStr: pass.dateStr,
        start: pass.shift.start,
        end: pass.shift.end,
        personId: pass.id,
        activities: pass.activities,
      });
    });
    linkUnmappedBookings();
    return bookings;
  }, [activityFills, alwaysShowResourceNeeds, careOrganisation, columns, employees, fills, getCellActivities, getScheduleShift, isActivityTimelineScenario, remainingPasses, resourceNeeds, resourceOrders]);

  const findSeriesCandidates = useCallback((targets: PassSeriesTarget[]): SubstituteCandidate[] => {
    if (targets.length === 0 || targets.some(target => target.unitId !== targets[0].unitId || target.role !== targets[0].role)) return [];
    const ordered = [...targets].sort((a, b) => seriesShiftBounds(a.dateStr, a.shift).start - seriesShiftBounds(b.dateStr, b.shift).start);
    return panelCandidates.filter(candidate => {
      if (candidate.role !== ordered[0].role) return false;
      const bookings = [...(candidateBookings[candidate.id] ?? [])];
      for (const target of ordered) {
        const bounds = seriesShiftBounds(target.dateStr, target.shift);
        const conflicts = bookings.some(booking => {
          const existing = seriesShiftBounds(booking.dateStr, { type: target.shift.type, start: booking.start, end: booking.end });
          return bounds.start < existing.end + 11 * 60 && existing.start < bounds.end + 11 * 60;
        });
        if (!getAvailableSubs(target.shift, parseDate(target.dateStr), 0, effectiveAvailabilityOverrides, substituteAbsences, [candidate]).length
          || conflicts || candidateHasRestConflict(candidate.id, parseDate(target.dateStr), target.shift, bookings, effectiveAvailabilityOverrides)) return false;
        bookings.push({ dateStr: target.dateStr, start: target.shift.start, end: target.shift.end, personId: target.personId });
      }
      return true;
    }).sort((a, b) => {
      const date = parseDate(ordered[0].dateStr);
      return candidateRankScore(b, date, ordered[0].shift, effectiveAvailabilityOverrides, substituteAbsences)
        - candidateRankScore(a, date, ordered[0].shift, effectiveAvailabilityOverrides, substituteAbsences);
    });
  }, [candidateBookings, effectiveAvailabilityOverrides, panelCandidates, substituteAbsences]);
  const seriesCandidates = useMemo(() => findSeriesCandidates(seriesTargets ?? []), [findSeriesCandidates, seriesTargets]);

  const openPassSeries = useCallback((targets: PassSeriesTarget[]) => {
    const unique = Array.from(new Map(targets.map(target => [`${target.personId}|${target.dateStr}`, target])).values())
      .sort((a, b) => seriesShiftBounds(a.dateStr, a.shift).start - seriesShiftBounds(b.dateStr, b.shift).start);
    if (unique.length === 0) return;
    const compatible = unique.length > 1 && unique.every(target => target.unitId === unique[0].unitId && target.role === unique[0].role);
    const seriesId = compatible ? unique.every(target => target.seriesId && target.seriesId === unique[0].seriesId)
      ? unique[0].seriesId : `care-series-${crypto.randomUUID()}` : undefined;
    const grouped = unique.map(target => ({ ...target, seriesId }));
    if (seriesId) {
      const keys = new Set(grouped.map(target => `${target.personId}|${target.dateStr}`));
      setResourceNeeds(current => current.map(need => keys.has(`${need.personId}|${need.dateStr}`) ? { ...need, seriesId } : need));
    }
    setSeriesCandidateId('');
    setSeriesTargets(grouped);
  }, []);

  const isCandidateBookingRelatedToSchedule = (personId: string, dateStr: string) => {
    if (highlightedCandidateId) {
      return (candidateBookings[highlightedCandidateId] ?? []).some(booking => booking.personId === personId && booking.dateStr === dateStr);
    }
    return highlightedPersonId === personId;
  };
  const relatedNeedIds = resourceNeeds.filter(need => {
    if (highlightedCandidateId) return isCandidateBookingRelatedToSchedule(need.personId, need.dateStr);
    if (highlightedPersonId) return need.personId === highlightedPersonId;
    return highlightedScheduleObject?.personId === need.personId && highlightedScheduleObject.dateStr === need.dateStr;
  }).map(need => need.id);
  const relatedOrderIds = resourceOrders.filter(order => {
    if (highlightedCandidateId) return isCandidateBookingRelatedToSchedule(order.personId, order.dateStr);
    if (highlightedPersonId) return order.personId === highlightedPersonId;
    return highlightedScheduleObject?.personId === order.personId && highlightedScheduleObject.dateStr === order.dateStr;
  }).map(order => order.id);
  const relatedCandidateBookingKeys = Object.entries(candidateBookings).flatMap(([candidateId, bookings]) => bookings
    .filter(booking => highlightedCandidateId
      ? candidateId === highlightedCandidateId
      : highlightedPersonId
        ? booking.personId === highlightedPersonId
        : Boolean(highlightedScheduleObject && booking.personId === highlightedScheduleObject.personId
          && booking.dateStr === highlightedScheduleObject.dateStr))
    .map(booking => `${candidateId}|${booking.dateStr}`));
  const relatedCandidateIds = [...new Set(relatedCandidateBookingKeys.map(key => key.split('|')[0]))];

  const personDetailEmployee = personDetailId
    ? employees.find(employee => employee.id === personDetailId) ?? null
    : null;
  const personDetailShiftDates = useMemo(() => {
    if (!personDetailEmployee) return [];
    return getPeriodDates(viewStart, period, columns)
      .filter(date => Boolean(getScheduleShift(personDetailEmployee.id, date, selectedPass)))
      .map(toDateStr);
  }, [absenceVersion, columns, getScheduleShift, period, personDetailEmployee, selectedPass, viewStart]);
  useEffect(() => {
    if (!personDetailEmployee) {
      setPersonDetailDate('');
      return;
    }
    setPersonDetailDate(current => period === 'ar' ? '' : personDetailShiftDates.includes(current)
      ? current : personDetailShiftDates.includes(TODAY_STR) ? TODAY_STR : personDetailShiftDates[0] ?? '');
  }, [period, personDetailEmployee?.id, personDetailShiftDates]);
  const passDetailKey = detailState ? `${detailState.empId}|${detailState.dateStr}` : '';
  const passDetailNoReplacement = noReplacementKeys.has(passDetailKey);
  const passDetailAssignmentFailure = detailState ? assignmentFailures[passDetailKey] : undefined;
  const passDetailResourceNeed = resourceNeedPrototype && detailState
    ? resourceNeeds.find(need => need.personId === detailState.empId && (need.sourceDateStr ?? need.dateStr) === detailState.dateStr && need.status !== 'Borttaget')
    : undefined;
  const passDetailResourceNeedOrder = passDetailResourceNeed
    ? resourceOrders.find(order => order.id === `resource-order-${passDetailResourceNeed.id}`)
    : undefined;
  const passDetailAssignedFill = detailState
    ? fills.find(fill => fill.personId === detailState.empId && fill.dateStr === detailState.dateStr)
    : undefined;
  const passDetailRemainingPass = detailState
    ? remainingPasses.find(pass => pass.id === detailState.empId && pass.dateStr === detailState.dateStr)
    : undefined;
  const passDetailAssignedActivity = detailState && hasAssignedActivityForPass(activityFills, passDetailKey);
  const passDetailOrder = detailState
    ? resourceOrders.find(order => order.personId === detailState.empId && order.dateStr === detailState.dateStr && order.status !== 'Avbruten')
    : undefined;
  const passDetailAssignedSubstituteId = passDetailAssignedFill?.substituteId
    ?? passDetailRemainingPass?.assignedSubstituteId
    ?? passDetailResourceNeed?.assignedSubstituteId
    ?? passDetailOrder?.acceptedSubstituteId;
  const passDetailAssignedCandidate = passDetailAssignedSubstituteId
    ? panelCandidates.find(candidate => candidate.id === passDetailAssignedSubstituteId)
    : undefined;
  const passDetailAssignedPersonSource = passDetailAssignedFill?.person
    ?? (passDetailRemainingPass?.assignedSubstituteId
      ? {
          name: passDetailRemainingPass.assignedSubstituteName ?? passDetailAssignedCandidate?.name ?? 'Vikarie',
          role: passDetailAssignedCandidate?.role ?? 'Vikarie',
        }
      : undefined)
    ?? (passDetailResourceNeed?.assignedSubstituteId
      ? {
          name: passDetailResourceNeed.assignedSubstituteName ?? passDetailAssignedCandidate?.name ?? 'Vikarie',
          role: passDetailAssignedCandidate?.role ?? 'Vikarie',
        }
      : undefined)
    ?? (passDetailOrder?.acceptedSubstituteId
      ? { name: passDetailAssignedCandidate?.name ?? 'Vikarie', role: passDetailAssignedCandidate?.role ?? 'Vikarie' }
      : undefined);
  const passDetailAssignedPerson = passDetailAssignedPersonSource
    ? { ...passDetailAssignedPersonSource, substituteId: passDetailAssignedSubstituteId }
    : undefined;
  const passDetailStatusLabel = !detailState ? undefined
    : passDetailNoReplacement ? 'Ersätt ej'
      : passDetailAssignmentFailure ? 'Kunde inte tillsättas'
      : passDetailResourceNeedOrder?.status ?? passDetailResourceNeed?.workflowStatus ?? passDetailResourceNeed?.status
        ?? (detailState.color === 'vacant'
          ? careOrganisation && RUNTIME_ABSENCE_SHIFTS[`${detailState.empId}|${detailState.dateStr}`]
            ? 'Frånvaro'
            : isAkutShift(detailState.empId, detailState.dateStr, selectedOrganisation) ? 'Akut resursbehov' : 'Resursbehov'
          : detailState.color === 'absence' ? 'Frånvaro'
            : detailState.color === 'filled' ? 'Tillsatt'
              : detailState.color === 'ordered' ? 'Beställd'
                : detailState.color === 'past' ? 'Historiskt pass' : 'Planerat');
  const passDetailStatusTone = passDetailStatusLabel === 'Tillsatt' ? 'positive'
    : passDetailStatusLabel === 'Ersätt ej' ? 'neutral'
      : passDetailStatusLabel === 'Frånvaro' || passDetailStatusLabel === 'Kunde inte tillsättas' ? 'negative'
      : passDetailStatusLabel?.includes('Resursbehov') || passDetailStatusLabel === 'Öppet' ? 'warning' : 'neutral';
  const passDetailContextType: ContextTargetType = detailState?.color === 'absence'
    ? 'absence'
    : detailState?.color === 'vacant' || passDetailRemainingPass ? 'vacant' : 'normal';
  const passDetailContextActions = detailState && detailState.color !== 'past'
    ? passDetailNoReplacement
      ? [{ id: 'clear-no-replacement' as const, text: 'Ta bort Ersätt ej', icon: 'rotate-left' }]
      : [...getContextActions(passDetailContextType, resourceNeedPrototype, Boolean(passDetailAssignedFill || passDetailRemainingPass?.assignedSubstituteId), Boolean(passDetailRemainingPass), careOrganisation)
        .filter(action => action.id !== 'show-details'),
        ...(careOrganisation && detailState.color === 'absence' && careCanAssess
          ? [{ id: 'mark-no-replacement' as const, text: 'Ersätt ej', icon: 'user-slash',
            disabled: Boolean(passDetailAssignedPerson || passDetailAssignedActivity || passDetailResourceNeed?.status === 'Tillsatt' || passDetailOrder?.status === 'Tillsatt'),
            title: passDetailAssignedPerson || passDetailAssignedActivity || passDetailResourceNeed?.status === 'Tillsatt' || passDetailOrder?.status === 'Tillsatt'
              ? 'Hantera tillsättningen innan passet markeras Ersätt ej'
              : 'Tar bort resursbehovet och avbryter en eventuell beställning' }] : [])]
    : [];
  const passDetailSchedule = useMemo<EmployeeDaySchedule | undefined>(() => {
    if (!detailState || !hasActivityTimeline) return undefined;
    return {
      dateStr: detailState.dateStr,
      shift: detailState.shift,
      activities: passDetailRemainingPass?.activities ?? getCellActivities(detailState.empId, parseDate(detailState.dateStr)),
      absenceLabel: passDetailRemainingPass ? (passDetailRemainingPass.assignedSubstituteId ? undefined : 'Resursbehov') : getAbsenceCaption(detailState.empId, detailState.dateStr),
    };
  }, [detailState, getCellActivities, hasActivityTimeline, passDetailRemainingPass]);
  const passDetailActivities = useMemo<CaseActivity[]>(() => {
    if (!detailState) return [];
    const passOrder = resourceOrders.find(order => order.personId === detailState.empId && order.dateStr === detailState.dateStr);
    const activities: CaseActivity[] = [{
      id: -1,
      type: 'system',
      author: 'Systemet',
      initials: 'S',
      time: 'Schemalagt',
      text: 'Passet finns i schemat',
      detail: `${detailState.dateStr} · ${detailState.shift.start}–${detailState.shift.end}`,
    }];
    if (RUNTIME_ABSENCE_SHIFTS[passDetailKey]) {
      activities.push({
        id: -2,
        type: 'status',
        author: 'Systemet',
        initials: 'S',
        time: 'Aktuell status',
        text: 'Frånvaro registrerad',
        detail: RUNTIME_ABSENCE_REASONS[passDetailKey] ?? 'Frånvaro',
      });
    }
    if (passDetailRemainingPass) {
      activities.push({
        id: -3,
        type: passDetailRemainingPass.assignedSubstituteId ? 'assignment' : 'status',
        author: 'Systemet',
        initials: 'S',
        time: 'Aktuell status',
        text: passDetailRemainingPass.assignedSubstituteName ? 'Pass kvar tillsattes' : 'Resursbehov – pass kvar',
        detail: `${passDetailRemainingPass.unit}${passDetailRemainingPass.assignedSubstituteName ? ` · ${passDetailRemainingPass.assignedSubstituteName}` : ''}`,
      });
    }
    return [
      ...activities,
      ...(passActivities[passDetailKey] ?? []),
      ...(passDetailResourceNeed ? resourceNeedActivities[passDetailResourceNeed.id] ?? [] : []),
      ...(passOrder ? orderActivities[passOrder.id] ?? [] : []),
    ];
  }, [detailState, orderActivities, passActivities, passDetailKey, passDetailRemainingPass, passDetailResourceNeed, resourceNeedActivities, resourceOrders]);
  const personDetailActivities = useMemo<CaseActivity[]>(() => {
    if (!personDetailEmployee) return [];
    const personId = personDetailEmployee.id;
    const relatedMessageActivities = [
      ...resourceOrders.filter(order => order.personId === personId).flatMap(order => orderActivities[order.id] ?? []),
      ...resourceNeeds.filter(need => need.personId === personId).flatMap(need => resourceNeedActivities[need.id] ?? []),
      ...Object.entries(passActivities).filter(([key]) => key.startsWith(`${personId}|`)).flatMap(([, activities]) => activities),
    ].filter(activity => activity.type === 'message');
    const visibleActivities = [...new Map<string, CaseActivity>([
      ...(personActivities[personId] ?? []),
      ...relatedMessageActivities,
    ].map(activity => [`${activity.id}:${activity.author}:${activity.text}`, activity] as const)).values()];
    return [{
      id: -1,
      type: 'system',
      author: 'Systemet',
      initials: 'S',
      time: 'Aktuell uppgift',
      text: 'Aktiv i schemat',
      detail: `${personDetailEmployee.role} · ${personDetailEmployee.organisation}`,
    }, ...visibleActivities];
  }, [orderActivities, passActivities, personActivities, personDetailEmployee, resourceNeedActivities, resourceNeeds, resourceOrders]);
  const staffingCaseNeed = resourceNeedDetail ?? (orderDetail?.id.startsWith('resource-order-')
    ? resourceNeeds.find(need => `resource-order-${need.id}` === orderDetail.id) : undefined);
  const staffingCaseOrder = orderDetail ?? (resourceNeedDetail
    ? resourceOrders.find(order => order.id === `resource-order-${resourceNeedDetail.id}` && order.status !== 'Avbruten') : undefined);
  const careDraftNeed: ResourceNeed | undefined = careOrganisation && resourceOrderDialogState && !staffingCaseNeed && !staffingCaseOrder
    ? { id: 'care-order-draft', personId: resourceOrderDialogState.personId,
        unitId: resourceOrderDialogState.unitId, personName: resourceOrderDialogState.personName,
        role: resourceOrderDialogState.role, dateStr: resourceOrderDialogState.dateStr,
        shift: resourceOrderDialogState.shift, activities: resourceOrderDialogState.activities,
        source: resourceOrderDialogState.resourceType === 'vikarie' ? 'frånvaro' : 'pass',
        reason: RUNTIME_ABSENCE_REASONS[`${resourceOrderDialogState.personId}|${resourceOrderDialogState.dateStr}`],
        status: 'Öppet', createdBy: selectedCarePersona.name, handledBy: 'Central bemanning' }
    : undefined;
  const staffingCaseItem = staffingCaseNeed ?? staffingCaseOrder ?? careDraftNeed;
  const staffingCaseSeriesMembers = staffingCaseNeed?.seriesId
    ? resourceNeeds.filter(need => need.seriesId === staffingCaseNeed.seriesId && need.status !== 'Borttaget') : [];
  const staffingCaseActivities = useMemo<CaseActivity[]>(() => {
    const all = [
      ...(staffingCaseNeed ? resourceNeedActivities[staffingCaseNeed.id] ?? [] : []),
      ...(staffingCaseOrder ? orderActivities[staffingCaseOrder.id] ?? [] : []),
      ...(careDraftNeed ? careOrderDraftMessages : []),
    ];
    return [...new Map(all.map(activity => [
      `${activity.type}|${activity.author}|${activity.time}|${activity.text}|${activity.detail ?? ''}`,
      activity,
    ])).values()].sort((a, b) => a.id - b.id);
  }, [careDraftNeed, careOrderDraftMessages, orderActivities, resourceNeedActivities, staffingCaseNeed, staffingCaseOrder]);
  const substituteDetail = substituteDetailState
    ? panelCandidates.find(substitute => substitute.id === substituteDetailState.substituteId) ?? null
    : null;
  const substituteDetailSource = substituteDetail ? SUB_DETAILS[substituteDetail.id] : null;
  const substituteDetailInfo = substituteDetailSource
    ? { ...substituteDetailSource, competencies: substituteDetail?.competencies ?? substituteDetailSource.competencies }
    : null;
  const substituteDetailDates = useMemo(() => {
    const visibleDates = columns.map(column => toDateStr(column.date));
    if (substituteDetailState?.dateStr && !visibleDates.includes(substituteDetailState.dateStr)) {
      return [substituteDetailState.dateStr, ...visibleDates];
    }
    return visibleDates.length > 0 ? visibleDates : [TODAY_STR];
  }, [columns, substituteDetailState?.dateStr]);
  const substituteDetailKey = substituteDetailState
    ? substituteAvailabilityKey(substituteDetailState.substituteId, substituteDetailState.dateStr)
    : '';
  const substituteDetailBooking = substituteDetailState
    ? (candidateBookings[substituteDetailState.substituteId] ?? []).find(booking => booking.dateStr === substituteDetailState.dateStr)
    : undefined;
  const substituteDetailAvailability = substituteDetailState && !substituteDetailBooking
    ? getSubAvailability(substituteDetailState.substituteId, parseDate(substituteDetailState.dateStr), effectiveAvailabilityOverrides, substituteAbsences)
    : null;
  const substituteDetailAbsence = substituteDetailKey ? substituteAbsences[substituteDetailKey] : undefined;
  const substituteDetailStatusLabel = substituteDetailAbsence
    ?? (substituteDetailBooking
      ? `Bokad ${substituteDetailBooking.start}–${substituteDetailBooking.end}`
      : substituteDetailAvailability
        ? `Tillgänglig ${fmtAvailTime(substituteDetailAvailability)}`
        : 'Ej tillgänglig');
  const substituteDetailStatusTone = substituteDetailAbsence ? 'negative'
    : substituteDetailBooking || substituteDetailAvailability ? 'positive' : 'neutral';
  const substituteDetailActivities = useMemo<CaseActivity[]>(() => {
    if (!substituteDetail) return [];
    return [{
      id: -1,
      type: 'system',
      author: 'Systemet',
      initials: 'S',
      time: 'Aktuell uppgift',
      text: 'Tillgänglig som vikarie',
      detail: `${substituteDetail.role} · ${substituteDetail.category}${candidateHoursSummary(substituteDetail, substituteDetailInfo ?? undefined) ? ` · ${candidateHoursSummary(substituteDetail, substituteDetailInfo ?? undefined)}` : ''}`,
    }, ...(substituteActivities[substituteDetail.id] ?? [])];
  }, [substituteActivities, substituteDetail, substituteDetailInfo]);

  useEffect(() => {
    if (!orderDetail) return;
    const keys = [`order:${orderDetail.id}`, `pass:${orderDetail.personId}|${orderDetail.dateStr}`, `person:${orderDetail.personId}`];
    if (orderDetail.id.startsWith('resource-order-')) keys.push(`need:${orderDetail.id.slice('resource-order-'.length)}`);
    markMessageEntitiesRead(keys);
  }, [markMessageEntitiesRead, orderDetail?.dateStr, orderDetail?.id, orderDetail?.personId, orderActivities]);

  useEffect(() => {
    if (!resourceNeedDetail) return;
    const order = resourceOrders.find(item => item.id === `resource-order-${resourceNeedDetail.id}`);
    const keys = [`need:${resourceNeedDetail.id}`, `pass:${resourceNeedDetail.personId}|${resourceNeedDetail.dateStr}`, `person:${resourceNeedDetail.personId}`];
    if (order) keys.push(`order:${order.id}`);
    markMessageEntitiesRead(keys);
  }, [markMessageEntitiesRead, orderActivities, resourceNeedActivities, resourceNeedDetail?.id, resourceOrders]);

  useEffect(() => {
    if (!detailState) return;
    const passKey = `${detailState.empId}|${detailState.dateStr}`;
    const keys = [`pass:${passKey}`, `person:${detailState.empId}`];
    const need = resourceNeeds.find(item => item.personId === detailState.empId && item.dateStr === detailState.dateStr && item.status !== 'Borttaget');
    const order = resourceOrders.find(item => item.personId === detailState.empId && item.dateStr === detailState.dateStr);
    if (need) keys.push(`need:${need.id}`);
    if (order) keys.push(`order:${order.id}`);
    markMessageEntitiesRead(keys);
  }, [detailState?.dateStr, detailState?.empId, markMessageEntitiesRead, orderActivities, passActivities, resourceNeedActivities, resourceNeeds, resourceOrders]);

  useEffect(() => {
    if (!personDetailEmployee) return;
    const personId = personDetailEmployee.id;
    const keys = [`person:${personId}`];
    resourceOrders.filter(order => order.personId === personId).forEach(order => {
      keys.push(`order:${order.id}`, `pass:${personId}|${order.dateStr}`);
      if (order.id.startsWith('resource-order-')) keys.push(`need:${order.id.slice('resource-order-'.length)}`);
    });
    resourceNeeds.filter(need => need.personId === personId).forEach(need => keys.push(`need:${need.id}`, `pass:${personId}|${need.dateStr}`));
    Object.keys(passActivities).filter(key => key.startsWith(`${personId}|`)).forEach(key => keys.push(`pass:${key}`));
    markMessageEntitiesRead(keys);
  }, [markMessageEntitiesRead, orderActivities, passActivities, personDetailEmployee?.id, personActivities, resourceNeedActivities, resourceNeeds, resourceOrders]);

  useEffect(() => {
    if (substituteDetailState) markMessageEntitiesRead([`substitute:${substituteDetailState.substituteId}`]);
  }, [markMessageEntitiesRead, substituteActivities, substituteDetailState?.substituteId]);

  const filteredEmployees = useMemo(() => {
    let list = employees;
    if (careOrganisation) {
      const scopes = selectedGroups.filter(id => id.startsWith('care:'));
      const effectiveScopes = scopes.length ? scopes : [CARE_ALL_GROUP_ID];
      const services = effectiveScopes.filter(scope => scope.startsWith('care:service:'));
      const regions = effectiveScopes.filter(scope => scope.startsWith('care:region:') || scope === 'care:outer');
      const units = effectiveScopes.filter(scope => scope.startsWith('care:unit:'));
      list = list.filter(employee => employee.unitId && careAccessibleUnitIds.has(employee.unitId)
        && (services.length === 0 || services.includes(`care:service:${employee.service}`))
        && (regions.length === 0 || regions.includes(`care:region:${employee.region}`)
          || (regions.includes('care:outer') && (employee.region === 'ytter-vast' || employee.region === 'ytter-ost')))
        && (units.length === 0 || units.includes(`care:unit:${employee.unitId}`)));
    }
    if (!careOrganisation && selectedGroups.length > 0 && !selectedGroups.includes('alla')) {
      if (alwaysShowResourceNeeds) {
        const selectedDepartments = selectedGroups.filter(id => id.startsWith('hospital:department:')).map(id => id.slice('hospital:department:'.length));
        const selectedTeams = selectedGroups.filter(id => id.startsWith('hospital:team:')).map(id => id.slice('hospital:team:'.length));
        const selectedRoles = selectedGroups.filter(id => id.startsWith('hospital:role:')).map(id => id.slice('hospital:role:'.length));
        const selectedOrganisation = selectedGroups.includes('hospital:org');
        list = list.filter(employee =>
          (!selectedOrganisation || employee.organisation.includes(HOSPITAL_ORGANISATION.label))
          && (selectedDepartments.length === 0 || selectedDepartments.includes(HOSPITAL_ORGANISATION.departments.find(department => department.label === employee.department)?.id ?? ''))
          && (selectedTeams.length === 0 || (employee.teamId && selectedTeams.includes(employee.teamId)))
          && (selectedRoles.length === 0 || selectedRoles.includes(employee.role)),
        );
      } else {
        list = list.filter(e => selectedGroups.some(gid => {
          if (gid === 'samverkanspass') {
            const employeeIndex = employees.findIndex(employee => employee.id === e.id);
            return columns.some(column => hasPoolDuty(employeeIndex, column.date));
          }
          return matchGroup(e, gid);
        }));
      }
    }
    if (textFilter.trim()) {
      const q = textFilter.toLowerCase();
      list = list.filter(e =>
        e.name.toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q)
      );
    }
    if (alwaysShowResourceNeeds && (showAbsences || showResourceNeeds)) {
      const absentPersonIds = new Set(Object.entries(RUNTIME_ABSENCE_SHIFTS)
        .filter(([key, shift]) => shiftOverlapsPeriod(key.slice(key.indexOf('|') + 1), shift, periodDates))
        .map(([key]) => key.slice(0, key.indexOf('|'))));
      const neededPersonIds = new Set(resourceNeeds
        .filter(need => need.status !== 'Borttaget' && shiftOverlapsPeriod(need.dateStr, need.shift, periodDates))
        .map(need => need.personId));
      list = list.filter(employee =>
        (showAbsences && absentPersonIds.has(employee.id))
        || (showResourceNeeds && neededPersonIds.has(employee.id)));
    }
    if (showVacancies) {
      list = list.filter(emp =>
        columns.some(col => {
          const ds = toDateStr(col.date);
          if (resourceNeedPrototype) {
            return Boolean(RUNTIME_ABSENCE_SHIFTS[`${emp.id}|${ds}`]) || resourceNeeds.some(need =>
              need.personId === emp.id && need.dateStr === ds && need.status !== 'Borttaget',
            );
          }
          return vacancyKeys.includes(`${emp.id}|${ds}`) &&
            !fills.some(f => f.personId === emp.id && f.dateStr === ds);
        })
      );
    }
    return list;
  }, [alwaysShowResourceNeeds, careOrganisation, careAccessibleUnitIds, employees, selectedGroups, textFilter, showVacancies, showAbsences, showResourceNeeds, periodDates, absenceVersion, columns, fills, vacancyKeys, resourceNeedPrototype, resourceNeeds]);

  const availablePassTypes = useMemo(() => {
    if (!alwaysShowResourceNeeds) return PASS_TYPES.filter(pass => pass.id !== 'alla').map(pass => pass.id);
    return [...new Set(filteredEmployees.flatMap(employee => columns.flatMap(column => {
      const shift = getScheduleShift(employee.id, column.date, 'alla');
      return shift ? [Object.entries(PASS_TO_SHIFT).find(([, type]) => type === shift.type)?.[0]].filter((id): id is string => Boolean(id)) : [];
    })))];
  }, [alwaysShowResourceNeeds, columns, filteredEmployees, getScheduleShift]);
  const passTypeOptions = useMemo(() => {
    const visibleTypes = isSchoolScenario(selectedOrganisation)
      ? availablePassTypes.filter(id => id === 'dag')
      : availablePassTypes;
    return PASS_TYPES.filter(pass => pass.id === 'alla' || visibleTypes.includes(pass.id));
  }, [availablePassTypes, selectedOrganisation]);
  const showPassTypeFilter = !alwaysShowResourceNeeds || availablePassTypes.length > 1;
  useEffect(() => {
    if (alwaysShowResourceNeeds && selectedPass !== 'alla' && !availablePassTypes.includes(selectedPass)) {
      setSelectedPass('alla');
    }
  }, [alwaysShowResourceNeeds, availablePassTypes, selectedPass]);

  const positiveResponseCount = resourceOrders.reduce((count, order) => {
    if (order.status === 'Tillsatt' || order.status === 'Avbruten') return count;
    return count + order.invitedSubstitutes.filter(invite => invite.response === 'Tillgänglig').length;
  }, 0);

  const availableGroups = useMemo(() => {
    if (careOrganisation) {
      const services = [...new Set(careAccessibleUnits.map(unit => unit.service))];
      return [
        { id: CARE_ALL_GROUP_ID, label: 'Alla medarbetare', category: 'team' as const },
        ...services.map(service => ({ id: `care:service:${service}`, label: `Verksamhet · ${CARE_SERVICE_LABELS[service]}`, category: 'department' as const })),
        ...(careAccessibleUnits.some(unit => unit.region === 'ytter-vast' || unit.region === 'ytter-ost')
          ? [{ id: 'care:outer', label: 'Område · Ytterområden', category: 'department' as const }] : []),
        ...CARE_REGIONS.filter(region => careAccessibleUnits.some(unit => unit.region === region.id)).map(region =>
          ({ id: `care:region:${region.id}`, label: `Område · ${region.label}`, category: 'department' as const })),
        ...careAccessibleUnits.map(unit => ({ id: `care:unit:${unit.id}`, label: `Enhet · ${unit.name} (${CARE_REGION_LABELS.get(unit.region)})`, category: 'team' as const })),
      ];
    }
    if (alwaysShowResourceNeeds) {
      const hospitalRoles = [...new Set<string>(employees.map(employee => employee.role))].sort((a, b) => a.localeCompare(b, 'sv'));
      return [
        { id: 'alla', label: 'Alla medarbetare', category: 'team' as const },
        { id: 'hospital:org', label: `Sjukhus · ${HOSPITAL_ORGANISATION.label}`, category: 'team' as const },
        ...HOSPITAL_ORGANISATION.departments.flatMap(department => [
          { id: `hospital:department:${department.id}`, label: `Avdelning · ${department.label}`, category: 'department' as const },
          ...HOSPITAL_ORGANISATION.teams.map((team, teamIndex) => ({
            id: `hospital:team:${department.id}-team-${teamIndex + 1}`,
            label: `${department.label} · ${team}`,
            category: 'team' as const,
          })),
        ]),
        ...hospitalRoles.map(role => ({ id: `hospital:role:${role}`, label: `Yrkesroll · ${role}`, category: 'role' as const })),
      ];
    }
    return [
      { id:'alla', label:'Alla medarbetare', category:'team' as const },
      ...ALL_GROUPS.filter(g => g.id !== 'alla' && (!isSchoolScenario(selectedOrganisation) || g.category !== 'team')),
    ];
  }, [alwaysShowResourceNeeds, careAccessibleUnits, careOrganisation, employees, selectedOrganisation]);

  // Each activity is a real staffing focus beneath a team, rather than a shift or absence.
  const organisationGroups = useMemo(() => {
    const ids = filteredEmployees.map(employee => employee.id);
    const visibleIds = new Set(ids);
    if (careOrganisation) {
      const visibleUnits = careAccessibleUnits.filter(unit => filteredEmployees.some(employee => employee.unitId === unit.id));
      const groups: OrganisationGroup[] = [{ id: CARE_ORGANISATION_ID, label: 'Omsorgsförvaltningen', kind: 'clinic', personIds: ids, depth: 0 }];
      [...new Set(visibleUnits.map(unit => unit.service))].forEach(service => {
        const serviceId = `care-service-${service}`;
        const serviceUnits = visibleUnits.filter(unit => unit.service === service);
        groups.push({ id: serviceId, label: CARE_SERVICE_LABELS[service], kind: 'department', parentId: CARE_ORGANISATION_ID,
          personIds: filteredEmployees.filter(employee => employee.service === service).map(employee => employee.id), depth: 1 });
        if (serviceUnits.some(unit => unit.region === 'ytter-vast' || unit.region === 'ytter-ost')) groups.push({
          id: `${serviceId}-ytter`, label: 'Ytterområden', kind: 'department', parentId: serviceId,
          personIds: filteredEmployees.filter(employee => employee.service === service && (employee.region === 'ytter-vast' || employee.region === 'ytter-ost')).map(employee => employee.id), depth: 2,
        });
        CARE_REGIONS.filter(region => serviceUnits.some(unit => unit.region === region.id)).forEach(region => {
          const regionId = `${serviceId}-${region.id}`;
          const outer = region.id === 'ytter-vast' || region.id === 'ytter-ost';
          groups.push({ id: regionId, label: region.label, kind: 'department', parentId: outer ? `${serviceId}-ytter` : serviceId,
            personIds: filteredEmployees.filter(employee => employee.service === service && employee.region === region.id).map(employee => employee.id), depth: outer ? 3 : 2 });
          serviceUnits.filter(unit => unit.region === region.id).forEach(unit => groups.push({ id: unit.id, label: unit.name,
            kind: 'team', parentId: regionId, personIds: filteredEmployees.filter(employee => employee.unitId === unit.id).map(employee => employee.id), depth: outer ? 4 : 3 }));
        });
      });
      return groups;
    }
    const members = (start: number, end: number) => employees.slice(start, end).map(employee => employee.id).filter(id => visibleIds.has(id));
    const root = alwaysShowResourceNeeds
      ? { id: HOSPITAL_ORGANISATION.id, label: HOSPITAL_ORGANISATION.label }
      : selectedOrganisation === 'clinic' ? ORGANISATION.clinic : SCHOOL_ORGANISATION;
    const result: OrganisationGroup[] = [
      { id: root.id, label: root.label, kind: 'clinic', personIds: ids, depth: 0 },
    ];
    const addActivityGroups = (parentId: string, personIds: string[], depth: number) => {
      const midpoint = Math.ceil(personIds.length / 2);
      const activityLabels = selectedOrganisation === 'clinic' ? ACTIVITIES_BY_ORGANISATION.clinic : ACTIVITIES_BY_ORGANISATION.school;
      activityLabels.forEach((label, index) => {
        const activityIds = personIds.slice(index === 0 ? 0 : midpoint, index === 0 ? midpoint : undefined);
        if (!activityIds.length) return;
        result.push({ id: `${parentId}-activity-${index + 1}`, label, kind: 'activity', parentId, personIds: activityIds, depth });
      });
    };
    const addTeamWithActivities = (teamId: string, teamLabel: string, parentId: string, personIds: string[], depth: number) => {
      result.push({ id: teamId, label: teamLabel, kind: 'team', parentId, personIds, depth });
      addActivityGroups(teamId, personIds, depth + 1);
    };
    if (alwaysShowResourceNeeds) {
      HOSPITAL_ORGANISATION.departments.forEach(department => {
        const departmentIds = employees
          .filter(employee => employee.department === department.label)
          .map(employee => employee.id)
          .filter(id => visibleIds.has(id));
        result.push({ id: department.id, label: department.label, kind: 'department', parentId: root.id, personIds: departmentIds, depth: 1 });
        HOSPITAL_ORGANISATION.teams.forEach((team, teamIndex) => {
          const teamId = `${department.id}-team-${teamIndex + 1}`;
          const teamIds = employees
            .filter(employee => employee.teamId === teamId)
            .map(employee => employee.id)
            .filter(id => visibleIds.has(id));
          result.push({ id: teamId, label: team, kind: 'team', parentId: department.id, personIds: teamIds, depth: 2 });
        });
      });
    } else if (selectedOrganisation === 'clinic') {
      ORGANISATION.departments.forEach((department, departmentIndex) => {
        const departmentIds = members(departmentIndex * 10, (departmentIndex + 1) * 10);
        result.push({ ...department, kind: 'department', parentId: root.id, personIds: departmentIds, depth: 1 });
        [0, 1].forEach(teamIndex => {
          const teamIds = members(departmentIndex * 10 + teamIndex * 5, departmentIndex * 10 + (teamIndex + 1) * 5);
          addTeamWithActivities(`${department.id}-team-${teamIndex + 1}`, `Team ${teamIndex + 1}`, department.id, teamIds, 2);
        });
      });
    } else {
      SCHOOL_ORGANISATION.preschools.forEach((preschool, preschoolIndex) => {
        const preschoolIds = members(preschoolIndex * 10, (preschoolIndex + 1) * 10);
        result.push({ id: preschool.id, label: preschool.label, kind: 'department', parentId: root.id, personIds: preschoolIds, depth: 1 });
        preschool.departments.forEach((departmentLabel, departmentIndex) => {
          const globalDepartmentIndex = preschoolIndex * 2 + departmentIndex;
          const departmentId = `${preschool.id}-avdelning-${departmentIndex + 1}`;
          const departmentIds = members(globalDepartmentIndex * 5, (globalDepartmentIndex + 1) * 5);
          result.push({ id: departmentId, label: `Avdelning ${departmentLabel}`, kind: 'department', parentId: preschool.id, personIds: departmentIds, depth: 2 });
          if (!isActivityTimelineScenario) addActivityGroups(departmentId, departmentIds, 3);
        });
      });
    }
    return result;
  }, [alwaysShowResourceNeeds, careAccessibleUnits, careOrganisation, employees, filteredEmployees, isActivityTimelineScenario, selectedOrganisation]);

  const resourceBoardOrgOptions = useMemo<ResourceBoardOrgOption[]>(() => {
    const allPersonIds = employees.map(employee => employee.id);
    const options: ResourceBoardOrgOption[] = [];
    if (careOrganisation) {
      const accessibleEmployees = employees.filter(employee => employee.unitId && careAccessibleUnitIds.has(employee.unitId));
      const addCareOption = (id: string, label: string, level: ResourceBoardOrgLevel, unitIds: string[]) => options.push({
        id, label, level, unitIds,
        personIds: accessibleEmployees.filter(employee => employee.unitId && unitIds.includes(employee.unitId)).map(employee => employee.id),
      });
      addCareOption(CARE_ORGANISATION_ID, 'Omsorgsförvaltningen', 'organisation', careAccessibleUnits.map(unit => unit.id));
      [...new Set(careAccessibleUnits.map(unit => unit.service))].forEach(service => addCareOption(`care-service-${service}`,
        CARE_SERVICE_LABELS[service], 'department', careAccessibleUnits.filter(unit => unit.service === service).map(unit => unit.id)));
      if (careAccessibleUnits.some(unit => unit.region === 'ytter-vast' || unit.region === 'ytter-ost')) addCareOption('care-region-ytter',
        'Ytterområden', 'department', careAccessibleUnits.filter(unit => unit.region === 'ytter-vast' || unit.region === 'ytter-ost').map(unit => unit.id));
      CARE_REGIONS.filter(region => careAccessibleUnits.some(unit => unit.region === region.id)).forEach(region => addCareOption(`care-region-${region.id}`,
        region.label, 'department', careAccessibleUnits.filter(unit => unit.region === region.id).map(unit => unit.id)));
      careAccessibleUnits.forEach(unit => addCareOption(unit.id, unit.name, 'team', [unit.id]));
    } else if (alwaysShowResourceNeeds) {
      options.push({ id: HOSPITAL_ORGANISATION.id, label: HOSPITAL_ORGANISATION.label, level: 'organisation', personIds: allPersonIds });
      HOSPITAL_ORGANISATION.departments.forEach(department => {
        const departmentEmployees = employees.filter(employee => employee.department === department.label);
        options.push({ id: department.id, label: department.label, level: 'department', personIds: departmentEmployees.map(employee => employee.id) });
        departmentEmployees.forEach(employee => {
          if (!employee.teamId || options.some(option => option.id === employee.teamId)) return;
          options.push({ id: employee.teamId, label: `${department.label} · ${employee.team}`, level: 'team', personIds: departmentEmployees.filter(teamMember => teamMember.teamId === employee.teamId).map(teamMember => teamMember.id) });
        });
      });
    } else if (selectedOrganisation === 'clinic') {
      options.push({ id: ORGANISATION.clinic.id, label: ORGANISATION.clinic.label, level: 'organisation', personIds: allPersonIds });
      ORGANISATION.departments.forEach((department, departmentIndex) => {
        const departmentMembers = employees.slice(departmentIndex * 10, (departmentIndex + 1) * 10).map(employee => employee.id);
        options.push({ id: department.id, label: department.label, level: 'department', personIds: departmentMembers });
        [0, 1].forEach(teamIndex => options.push({
          id: `${department.id}-team-${teamIndex + 1}`,
          label: `Team ${teamIndex + 1}`,
          level: 'team',
          personIds: employees.slice(departmentIndex * 10 + teamIndex * 5, departmentIndex * 10 + (teamIndex + 1) * 5).map(employee => employee.id),
        }));
      });
    } else {
      options.push({ id: 'education-administration', label: 'Utbildningsförvaltningen', level: 'education', personIds: allPersonIds });
      options.push({ id: SCHOOL_ORGANISATION.id, label: SCHOOL_ORGANISATION.label, level: 'rectorate', personIds: allPersonIds });
      SCHOOL_ORGANISATION.preschools.forEach((preschool, preschoolIndex) => {
        const preschoolMembers = employees.slice(preschoolIndex * 10, (preschoolIndex + 1) * 10).map(employee => employee.id);
        options.push({ id: preschool.id, label: preschool.label, level: 'preschool', personIds: preschoolMembers });
        preschool.departments.forEach((departmentLabel, departmentIndex) => {
          const groupIndex = preschoolIndex * 2 + departmentIndex;
          options.push({
            id: `${preschool.id}-avdelning-${departmentIndex + 1}`,
            label: `Avdelning ${departmentLabel}`,
            level: 'department',
            personIds: employees.slice(groupIndex * 5, (groupIndex + 1) * 5).map(employee => employee.id),
          });
        });
      });
    }
    return options;
  }, [alwaysShowResourceNeeds, careAccessibleUnitIds, careAccessibleUnits, careOrganisation, employees, selectedOrganisation]);
  const resourceBoardActivityKinds = useMemo<ActivityKind[]>(() =>
    hasActivityTimeline ? Object.keys(careOrganisation ? CARE_ACTIVITY_TYPES : alwaysShowResourceNeeds ? HOSPITAL_ACTIVITY_TYPES : PRESCHOOL_ACTIVITY_TYPES) as ActivityKind[] : [],
  [alwaysShowResourceNeeds, careOrganisation, hasActivityTimeline]);

  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const lastFeedbackPeriodRef = useRef<PeriodType>(period);
  const periodNavigationTargetRef = useRef<Date | null>(null);
  useEffect(() => {
    setSelectedGroups(careOrganisation && defaultCareGroupId ? [defaultCareGroupId] : []);
    setSelectedPass('alla');
    setCollapsedGroups([]);
  }, [careOrganisation, defaultCareGroupId, selectedCarePersona.id, selectedOrganisation]);
  useEffect(() => {
    if (feedbackViewParts && lastFeedbackPeriodRef.current === period) return;
    lastFeedbackPeriodRef.current = period;
    const navigationTarget = periodNavigationTargetRef.current;
    periodNavigationTargetRef.current = null;
    setViewStart(navigationTarget ?? initialPeriodStart(period, new Date(TODAY_STR)));
  }, [period, selectedOrganisation]);
  const toggleGroup = (id: string) => setCollapsedGroups(current =>
    current.includes(id) ? current.filter(groupId => groupId !== id) : [...current, id],
  );

  const minimumKey = (group: OrganisationGroup, passType: string) => `${group.id}|${passType}`;
  const minimumFor = (group: OrganisationGroup, passType = selectedPass === 'alla' ? 'dag' : selectedPass) =>
    minimumValues[minimumKey(group, passType)] ?? Math.ceil(group.personIds.length * 0.6);

  const passTypesForTeam = (group: OrganisationGroup) => PASS_TYPES.filter(pass => pass.id !== 'alla' && group.personIds.some(personId =>
    columns.some(column => Boolean(getScheduleShift(personId, column.date, pass.id))),
  ));

  const openOrganisationSettings = (group: OrganisationGroup) => {
    if (group.kind !== 'team') return;
    const availablePassTypes = passTypesForTeam(group);
    const initialPassType = availablePassTypes[0]?.id ?? 'alla';
    setOrganisationSettings(group);
    setMinimumPassType(initialPassType);
    setMinimumDraft(minimumFor(group, initialPassType));
    setOrganisationMenu(null);
  };

  const poolPeopleInGroup = (group: OrganisationGroup) => {
    if (careOrganisation) return 0;
    const dates = columns.map(column => column.date);
    return group.personIds.filter(personId => {
      const index = employees.findIndex(employee => employee.id === personId);
      return dates.some(date => (!isSchoolScenario(selectedOrganisation) || !isWknd(date)) && hasPoolDuty(index, date));
    }).length;
  };

  const teamBelowMinimum = (group: OrganisationGroup, col: ViewColumn) => {
    if (group.kind !== 'team' || selectedPass === 'alla') return false;
    const scheduled = group.personIds.filter(personId => Boolean(getScheduleShift(personId, col.date, selectedPass))).length;
    if (scheduled === 0) return false;
    const summary = renderPresenceCell(group.personIds, col);
    return summary.present < minimumFor(group, selectedPass);
  };

  const renderPresenceCell = (personIds: string[], col: ViewColumn, passFilter = selectedPass) => {
    if (viewType === 'year-columns') {
      const y = col.date.getFullYear();
      const m = col.date.getMonth();
      const days = daysInMonth(y, m);
      let present = 0;
      let absent = 0;
      let pool = 0;
      personIds.forEach(id => {
        for (let day = 1; day <= days; day += 1) {
          const date = new Date(y, m, day);
          const shift = getScheduleShift(id, date, passFilter);
          if (shift) {
            if (RUNTIME_ABSENCE_SHIFTS[`${id}|${toDateStr(date)}`]) absent += 1;
            else present += 1;
          }
          if (!careOrganisation && (!isSchoolScenario(selectedOrganisation) || !isWknd(date)) && hasPoolDuty(employees.findIndex(employee => employee.id === id), date)) pool += 1;
        }
      });
      const total = Math.max(1, present + absent);
      return { present, absent, pool, presentWidth: `${present / total * 100}%`, absentWidth: `${absent / total * 100}%` };
    }
    let present = 0;
    let absent = 0;
    let pool = 0;
    personIds.forEach(id => {
      const ds = toDateStr(col.date);
      if (getScheduleShift(id, col.date, passFilter)) {
        if (RUNTIME_ABSENCE_SHIFTS[`${id}|${ds}`]) absent += 1;
        else present += 1;
      }
      if (!careOrganisation && hasPoolDuty(employees.findIndex(employee => employee.id === id), col.date)) pool += 1;
    });
    const total = Math.max(1, personIds.length);
    return { present, absent, pool, presentWidth: `${present / total * 100}%`, absentWidth: `${absent / total * 100}%` };
  };

  const renderOrganisationRow = (group: OrganisationGroup) => {
    const collapsed = collapsedGroups.includes(group.id);
    const poolPeople = poolPeopleInGroup(group);
    return (
      <tr key={group.id} className={`schema-org-row schema-org-${group.kind} schema-org-level-${group.depth ?? 0}`}>
        <td
          className="schema-employee-cell schema-org-label-cell"
          style={{ paddingLeft: `${10 + (group.depth ?? 0) * 18}px` }}
          onContextMenu={event => { event.preventDefault(); setOrganisationMenu(group); }}
        >
          <button className="schema-org-toggle" onClick={() => toggleGroup(group.id)} aria-label={`${collapsed ? 'Visa' : 'Dölj'} ${group.label}`}>
            <i className={`fa-solid fa-chevron-${collapsed ? 'right' : 'down'}`} />
          </button>
          <span className="schema-org-label">{group.label}</span>
          {poolPeople > 0 && (
            <span className="schema-org-label-pool-dots" aria-label={`${poolPeople} medarbetare med samverkanspass`}>
              {Array.from({ length: Math.min(poolPeople, 4) }, (_, dotIndex) => <i key={dotIndex} />)}
            </span>
          )}
          <ContextKebabButton className="schema-context-kebab-cell" targetSelector=".schema-org-label-cell" label={`Fler åtgärder för ${group.label}`} />
        </td>
        {columns.map((col, index) => {
          if (alwaysShowResourceNeeds && !careOrganisation) {
            return <td key={index} className={['schema-day-cell', 'schema-org-summary-cell', 'schema-hospital-organisation-empty', col.isWeekend ? 'schema-weekend-cell' : '', toDateStr(col.date) === TODAY_STR ? 'schema-today-col' : ''].filter(Boolean).join(' ')} aria-hidden="true" />;
          }
          const summary = renderPresenceCell(group.personIds, col);
          const coverageTarget = careOrganisation ? summary.present + summary.absent : group.personIds.length;
          const belowMinimum = !hideMinimumStaffing && teamBelowMinimum(group, col);
          const pastOrganisationCell = resourceNeedPrototype && toDateStr(col.date) < TODAY_STR;
          return (
            <td key={index} className={['schema-day-cell', 'schema-org-summary-cell', col.isWeekend ? 'schema-weekend-cell' : '', toDateStr(col.date) === TODAY_STR ? 'schema-today-col' : '', pastOrganisationCell ? 'schema-org-past-cell' : '', belowMinimum ? 'schema-org-under-minimum' : ''].filter(Boolean).join(' ')} title={belowMinimum ? 'Ett eller flera team ligger under minimibemanning' : undefined}>
              {useAlternativeOrganisationVisualization ? (
                <div className="schema-org-coverage-content" aria-label={`${summary.present} på plats, ${summary.absent} frånvarande, ${summary.pool} i pool`}>
                  <div className="schema-org-coverage-numbers" aria-label={`${summary.present} av ${coverageTarget} på plats`}>
                    <span className={summary.present < coverageTarget ? 'schema-org-coverage-present-missing' : 'schema-org-coverage-present'}>{summary.present}</span>
                    <span className="schema-org-coverage-target">{coverageTarget}</span>
                  </div>
                  <span className="schema-org-coverage-label">på plats / börvärde</span>
                </div>
              ) : (
                <div className="schema-org-summary-content" aria-label={`${summary.present} på plats, ${summary.absent} frånvarande, ${summary.pool} i pool`}>
                  <div className="schema-org-summary-bar">
                    <span className="schema-org-present-bar" style={{ width: summary.presentWidth }} />
                    <span className="schema-org-absent-bar" style={{ width: summary.absentWidth }} />
                    {group.kind === 'team' && <span className="schema-org-minimum-marker" style={{ left: `${minimumFor(group, selectedPass === 'alla' ? 'dag' : selectedPass) / Math.max(1, group.personIds.length) * 100}%` }} />}
                  </div>
                  <span className="schema-org-summary-numbers"><b>{summary.present} av {group.personIds.length}</b></span>
                  <span
                    className={`schema-org-pool-count${summary.pool === 0 ? ' schema-org-pool-count-empty' : ''}`}
                    aria-label={summary.pool > 0 ? `${summary.pool} samverkanspass` : undefined}
                    aria-hidden={summary.pool === 0 ? true : undefined}
                  >
                    {Array.from({ length: Math.min(summary.pool, 4) }, (_, dotIndex) => <i key={dotIndex} />)}
                  </span>
                </div>
              )}
            </td>
          );
        })}
      </tr>
    );
  };

  type ScheduleRow =
    | { type: 'group'; group: OrganisationGroup }
    | { type: 'employee'; employee: typeof employees[number] }
    | { type: 'remaining-pass'; pass: RemainingPass };

  const careSortDay = columns.find(column => toDateStr(column.date) === TODAY_STR)?.date ?? columns[0]?.date ?? viewStart;
  const careSortDayStr = toDateStr(careSortDay);
  const sortedCareEmployees = useMemo(() => {
    if (!careOrganisation || careEmployeeSort === 'unit-role') return filteredEmployees;
    const date = parseDate(careSortDayStr);
    const vacantPersonIds = new Set(resourceNeeds.filter(need => need.dateStr === careSortDayStr
      && need.status !== 'Borttaget' && need.source !== 'pass').map(need => need.personId));
    const entries = filteredEmployees.map((employee, index) => {
      const shift = getScheduleShift(employee.id, date, 'alla');
      const absent = Boolean(RUNTIME_ABSENCE_SHIFTS[`${employee.id}|${careSortDayStr}`]);
      const vacant = vacantPersonIds.has(employee.id) || vacancyKeys.includes(`${employee.id}|${careSortDayStr}`);
      return { employee, index, shift, absent, vacant };
    });
    entries.sort((left, right) => {
      if (careEmployeeSort === 'name') return left.employee.name.localeCompare(right.employee.name, 'sv') || left.index - right.index;
      if (careEmployeeSort === 'absence') return Number(right.absent) - Number(left.absent) || left.index - right.index;
      const category = (entry: typeof entries[number]) => entry.absent || entry.vacant ? 2 : entry.shift ? 0 : 1;
      return category(left) - category(right)
        || (category(left) === 0 ? timeMinutes(left.shift!.start) - timeMinutes(right.shift!.start) : 0)
        || left.index - right.index;
    });
    return entries.map(entry => entry.employee);
  }, [absenceVersion, careEmployeeSort, careOrganisation, careSortDayStr, filteredEmployees, getScheduleShift, resourceNeeds, vacancyKeys]);

  // Omsorgsvyn visar enbart medarbetare; arbetsplatsen står på varje rad.
  // Övriga scenarier behåller sin trädprojektion.
  const scheduleRows: ScheduleRow[] = [];
  const rootId = careOrganisation ? CARE_ORGANISATION_ID : alwaysShowResourceNeeds
    ? HOSPITAL_ORGANISATION.id
    : selectedOrganisation === 'clinic' ? ORGANISATION.clinic.id : SCHOOL_ORGANISATION.id;
  const visibleRemainingPasses = isActivityTimelineScenario && viewType !== 'year-columns'
    ? remainingPasses.filter(pass => columns.some(column => toDateStr(column.date) === pass.dateStr))
    : [];
  if (careOrganisation) {
    sortedCareEmployees.forEach(employee => scheduleRows.push({ type: 'employee', employee }));
  } else if (alwaysShowResourceNeeds) {
    filteredEmployees.forEach(employee => scheduleRows.push({ type: 'employee', employee }));
    visibleRemainingPasses.forEach(pass => scheduleRows.push({ type: 'remaining-pass', pass }));
  }
  const groupsContainingRemainingPasses = new Set<string>();
  visibleRemainingPasses.forEach(pass => {
    let groupId: string | undefined = pass.unitId;
    while (groupId) {
      groupsContainingRemainingPasses.add(groupId);
      groupId = organisationGroups.find(group => group.id === groupId)?.parentId;
    }
  });
  const appendGroup = (group: OrganisationGroup) => {
    if (group.personIds.length === 0 && !groupsContainingRemainingPasses.has(group.id)) return;
    scheduleRows.push({ type: 'group', group });
    if (collapsedGroups.includes(group.id)) return;
    if (careOrganisation && group.kind === 'team') {
      group.personIds.forEach(personId => {
        const employee = filteredEmployees.find(item => item.id === personId);
        if (employee) scheduleRows.push({ type: 'employee', employee });
      });
      return;
    }
    if (group.kind === 'activity') {
      group.personIds.forEach(personId => {
        const employee = filteredEmployees.find(item => item.id === personId);
        if (employee) scheduleRows.push({ type: 'employee', employee });
      });
      return;
    }
    if (isActivityTimelineScenario && group.kind === 'department' && group.depth === 2) {
      group.personIds.forEach(personId => {
        const employee = filteredEmployees.find(item => item.id === personId);
        if (employee) scheduleRows.push({ type: 'employee', employee });
      });
      visibleRemainingPasses
        .filter(pass => pass.unitId === group.id)
        .forEach(pass => scheduleRows.push({ type: 'remaining-pass', pass }));
      return;
    }
    organisationGroups.filter(child => child.parentId === group.id).forEach(appendGroup);
  };
  const rootGroup = organisationGroups.find(group => group.id === rootId);
  if (!careOrganisation && !alwaysShowResourceNeeds && rootGroup) appendGroup(rootGroup);
  useEffect(() => {
    if (!careOrganisation) {
      setSelectedScheduleCellKeys(current => current.length ? [] : current);
      setSelectedSchedulePersonIds(current => current.length ? [] : current);
      scheduleSelectionAnchorRef.current = null;
    }
  }, [careOrganisation]);
  // ── Handlers: navigation / filters ──
  const navigate = (dir: 1|-1) => setViewStart(prev => {
    let next = navStep(period, dir, prev);
    if (isSchoolScenario(selectedOrganisation) && period === 'dag' && isWknd(next)) {
      next = addDays(next, dir > 0 ? (next.getDay() === 6 ? 2 : 1) : (next.getDay() === 0 ? -2 : -1));
    }
    return next;
  });

  const changePeriod = (p: PeriodType) => {
    periodNavigationTargetRef.current = null;
    setPeriod(p);
    setViewStart(initialPeriodStart(p, new Date(TODAY_STR)));
  };
  const openSchedulePeriod = (nextPeriod: PeriodType, startDate: Date) => {
    periodNavigationTargetRef.current = nextPeriod === period ? null : startDate;
    setPeriod(nextPeriod);
    setViewStart(startDate);
  };

  // ── Handlers: sub panel ──
  const createResourceNeed = useCallback((personId: string, dateStr: string, shift: Shift, reason?: AbsenceReason, source: ResourceNeed['source'] = 'pass', markVacant = source !== 'pass', seriesId?: string) => {
    if (!resourceNeedPrototype || !careCanAssess || (careOrganisation && !careAccessibleUnitIds.has(CARE_STAFF_POSITION.get(personId)?.unitId ?? ''))) return;
    if (careOrganisation && noReplacementKeys.has(`${personId}|${dateStr}`)) return;
    const employee = employees.find(item => item.id === personId);
    const remainingPass = remainingPasses.find(pass => pass.id === personId && pass.dateStr === dateStr);
    if (!employee && !remainingPass) return;
    const priorNeed = resourceNeeds.find(need => need.personId === personId && need.dateStr === dateStr);
    if (priorNeed && priorNeed.status !== 'Borttaget') return;
    const id = priorNeed?.id ?? `resource-need-${personId}|${dateStr}`;
    const staffingShift = careOrganisation ? getAbsenceStaffingShift(personId, dateStr, shift) : shift;
    setResourceNeeds(current => {
      const existing = current.find(need => need.personId === personId && need.dateStr === dateStr);
      if (existing && existing.status !== 'Borttaget') return current;
      const next = current.filter(need => need.personId !== personId || need.dateStr !== dateStr);
      return [...next, {
        id,
        seriesId,
        personId,
        personName: employee?.name ?? 'Pass kvar',
        role: employee?.role ?? 'Vikarie',
        dateStr,
        shift: staffingShift,
        activities: employee ? getCellActivities(personId, parseDate(dateStr)) : remainingPass?.activities,
        reason,
        source,
        status: 'Öppet' as const,
        createdBy: 'Du',
        handledBy: careOrganisation ? 'Central bemanning' : 'Lena Sjöberg',
      }];
    });
    if (markVacant) setVacancyKeys(previous => previous.includes(`${personId}|${dateStr}`) ? previous : [...previous, `${personId}|${dateStr}`]);
    addResourceNeedActivity(id, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: 'Resursbehov skapades',
      detail: `${employee?.name ?? 'Pass kvar'} · ${dateStr} · ${staffingShift.start}–${staffingShift.end}${reason ? ` · ${reason}` : ''}`,
    });
  }, [addResourceNeedActivity, careAccessibleUnitIds, careCanAssess, careOrganisation, employees, getCellActivities, noReplacementKeys, remainingPasses, resourceNeedPrototype, resourceNeeds]);

  useEffect(() => {
    if (!resourceNeedPrototype || !automation?.isAutomationActive || !automation.autoCreateNeeds) return;
    Object.entries(RUNTIME_ABSENCE_SHIFTS).forEach(([key]) => {
      const [personId, dateStr] = key.split('|');
      if (!personId || !dateStr) return;
      const shift = getScheduleShift(personId, parseDate(dateStr), 'alla');
      if (!shift) return;
      const reason = RUNTIME_ABSENCE_REASONS[key];
      const hasActiveNeed = resourceNeeds.some(need =>
        need.personId === personId && need.dateStr === dateStr && need.status !== 'Borttaget',
      );
      if (!hasActiveNeed) createResourceNeed(personId, dateStr, shift, reason, 'frånvaro');
    });
  }, [automation?.isAutomationActive, automation?.autoCreateNeeds, createResourceNeed, getScheduleShift, resourceNeedPrototype, resourceNeeds]);

  const handleOpenVacancyPanel = useCallback((personId: string, dateStr: string, matchCandidates = false) => {
    if (!careCanStaff) return;
    const emp   = employees.find(e => e.id === personId);
    const shift = getScheduleShift(personId, parseDate(dateStr), 'alla');
    if (!shift) return;
    const staffingShift = careOrganisation ? getAbsenceStaffingShift(personId, dateStr, shift) : shift;
    if (matchCandidates) focusPassForCandidates(personId, dateStr);
    setResourceNeedAssignmentId(null);
    setOrderAssignment(null);
    setSubPanelState({ personId, dateStr, shift: staffingShift, fillType:'substitute', targetPersonName: emp?.name ?? '', targetUnit: emp?.department, targetType: 'pass', targetRole: emp?.role, matchCandidates });
    setSubPanelBrowseAll(false);
    setSubPanelOpen(true);
  }, [careCanStaff, careOrganisation, employees, focusPassForCandidates, getScheduleShift]);

  const handleOpenRemainingPassPanel = useCallback((pass: RemainingPass, matchCandidates = false) => {
    if (matchCandidates) focusPassForCandidates(pass.id, pass.dateStr);
    setResourceNeedAssignmentId(null);
    setOrderAssignment(null);
    setSubPanelState({
      personId: pass.id,
      dateStr: pass.dateStr,
      shift: pass.shift,
      fillType: 'substitute',
      targetPersonName: 'Resursbehov',
      targetUnit: pass.unit,
      targetType: 'pass',
      targetRemainingPassId: pass.id,
      unitLocked: true,
      matchCandidates,
    });
    setSubPanelBrowseAll(false);
    setSubPanelOpen(true);
    setDetailState(null);
  }, [focusPassForCandidates]);

  const handleOpenScheduleActivityPanel = useCallback((personId: string, dateStr: string, activity: ScheduleActivity, targetPersonName: string, targetUnit: string) => {
    setResourceNeedAssignmentId(null);
    setOrderAssignment(null);
    setSubPanelState({
      personId,
      dateStr,
      shift: { type: 'day', start: activity.start, end: activity.end },
      fillType: 'substitute',
      targetPersonName,
      targetUnit,
      targetType: 'activity',
      targetActivityId: activity.id,
      targetActivityLabel: activity.label,
      unitLocked: true,
    });
    setSubPanelBrowseAll(false);
    setSubPanelOpen(true);
    setDetailState(null);
  }, []);

  const handleOpenExtraPanel = useCallback((personId: string, dateStr: string) => {
    const emp   = employees.find(e => e.id === personId);
    const shift = getScheduleShift(personId, parseDate(dateStr), 'alla');
    if (!shift) return;
    setSubPanelState({ personId, dateStr, shift, fillType:'extra', targetPersonName: emp?.name ?? '', targetUnit: emp?.department });
    setSubPanelBrowseAll(false);
    setSubPanelOpen(true);
  }, [employees, getScheduleShift]);

  const handleCloseSubPanel = useCallback(() => {
    setSubPanelOpen(false);
    setPassToReveal(null);
    setSubPanelBrowseAll(false);
    setOrderAssignment(null);
    setResourceNeedAssignmentId(null);
  }, []);

  const handleOpenAllSubstitutes = useCallback(() => {
    if (!careCanStaff) return;
    if (subPanelOpen && subPanelBrowseAll) {
      handleCloseSubPanel();
      return;
    }
    setSubPanelState(null);
    setResourceNeedAssignmentId(null);
    setSubPanelBrowseAll(true);
    setSubPanelOpen(true);
  }, [careCanStaff, handleCloseSubPanel, subPanelBrowseAll, subPanelOpen]);

  const initialFeedbackPanelOpenedRef = useRef(false);
  useEffect(() => {
    if (initialFeedbackPanelOpenedRef.current || new URLSearchParams(window.location.search).get('feedbackTarget') !== 'candidate') return;
    initialFeedbackPanelOpenedRef.current = true;
    handleOpenAllSubstitutes();
  }, [handleOpenAllSubstitutes]);

  const handleOpenCandidatesFromSelection = useCallback(() => {
    if (!careCanStaff) return;
    const selectedPass = activeView === 'schema' && isPrimaryScheduleSelection ? highlightedScheduleObject : null;
    if (!selectedPass) {
      handleOpenAllSubstitutes();
      return;
    }

    const { personId, dateStr } = selectedPass;
    const remainingPass = remainingPasses.find(pass => pass.id === personId && pass.dateStr === dateStr);
    if (!remainingPass && !getScheduleShift(personId, parseDate(dateStr), 'alla')) {
      handleOpenAllSubstitutes();
      return;
    }

    if (subPanelOpen && !subPanelBrowseAll && subPanelState?.personId === personId
      && subPanelState.dateStr === dateStr && subPanelState.matchCandidates) {
      handleCloseSubPanel();
      return;
    }

    if (remainingPass) handleOpenRemainingPassPanel(remainingPass, true);
    else handleOpenVacancyPanel(personId, dateStr, true);
  }, [activeView, careCanStaff, getScheduleShift, handleCloseSubPanel, handleOpenAllSubstitutes, handleOpenRemainingPassPanel, handleOpenVacancyPanel, highlightedScheduleObject, isPrimaryScheduleSelection, remainingPasses, subPanelBrowseAll, subPanelOpen, subPanelState]);

  const handleOpenSubstituteDetails = useCallback((substituteId: string, dateStr: string, directAssignmentAllowed?: boolean) => {
    if (!careCanStaff) return;
    setReturnToSubstitutePanel(subPanelOpen);
    setSubPanelOpen(false);
    setSubstituteDetailState({ substituteId, dateStr, directAssignmentAllowed });
  }, [careCanStaff, subPanelOpen]);

  const handleCloseSubstituteDetails = useCallback(() => {
    setSubstituteDetailState(null);
    if (returnToSubstitutePanel) setSubPanelOpen(true);
    setReturnToSubstitutePanel(false);
  }, [returnToSubstitutePanel]);

  const handleSetSubstituteAvailability = useCallback((substituteId: string, dateStr: string, availability: SubAvailability | null) => {
    const key = substituteAvailabilityKey(substituteId, dateStr);
    const substitute = panelCandidates.find(item => item.id === substituteId);
    setSubstituteAvailabilityOverrides(current => ({ ...current, [key]: availability }));
    addSubstituteActivity(substituteId, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: availability ? 'Tillgänglighet ändrades' : 'Markerad som ej tillgänglig',
      detail: availability ? `${dateStr} · ${fmtAvailTime(availability)}` : `${dateStr} · ${substitute?.name ?? 'Vikarie'}`,
    });
  }, [addSubstituteActivity, panelCandidates]);

  const handleRestoreSubstituteAvailability = useCallback((substituteId: string, dateStr: string) => {
    const key = substituteAvailabilityKey(substituteId, dateStr);
    setSubstituteAvailabilityOverrides(current => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    addSubstituteActivity(substituteId, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu', text: 'Tillgänglighet återställd',
      detail: `${dateStr} · Grundtillgängligheten används igen`,
    });
  }, [addSubstituteActivity]);

  const handleReportSubstituteSick = useCallback((substituteId: string, dateStr: string) => {
    const key = substituteAvailabilityKey(substituteId, dateStr);
    setSubstituteAbsences(current => ({ ...current, [key]: 'Sjuk' }));
    addSubstituteActivity(substituteId, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu', text: 'Sjukanmälan registrerades', detail: dateStr,
    });
  }, [addSubstituteActivity]);

  const handleClearSubstituteSickness = useCallback((substituteId: string, dateStr: string) => {
    const key = substituteAvailabilityKey(substituteId, dateStr);
    setSubstituteAbsences(current => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    addSubstituteActivity(substituteId, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu', text: 'Sjukanmälan togs bort', detail: dateStr,
    });
  }, [addSubstituteActivity]);

  const handleOpenOrderSubstitutePanel = useCallback((order: ResourceOrder) => {
    if (!careCanStaff) return;
    const employee = employees.find(item => item.id === order.personId);
    setOrderAssignment(order);
    setSubPanelState({
      personId: order.personId,
      dateStr: order.dateStr,
      shift: order.shift,
      fillType: order.resourceType === 'vikarie' ? 'substitute' : 'extra',
      targetPersonName: order.personName,
      targetUnit: careOrganisation ? careWorkplace(order.personId, order.unitId) : employee?.department ?? order.role,
      targetRole: order.role,
    });
    setSubPanelBrowseAll(false);
    setSubPanelOpen(true);
  }, [careCanStaff, careOrganisation, employees]);

  const handleOpenResourceNeedAssignment = useCallback((need: ResourceNeed, matchCandidates = false) => {
    if (!careCanStaff || (careOrganisation && !careAccessibleUnitIds.has(careItemUnitId(need) ?? ''))) return;
    if (matchCandidates) focusPassForCandidates(need.personId, need.dateStr);
    const employee = employees.find(item => item.id === need.personId);
    const remainingPass = remainingPasses.find(pass => pass.id === need.personId && pass.dateStr === need.dateStr);
    setResourceNeedAssignmentId(need.id);
    setSubPanelState({
      personId: need.personId,
      dateStr: need.dateStr,
      shift: need.shift,
      fillType: need.source === 'pass' ? 'extra' : 'substitute',
      targetPersonName: need.personName,
      targetUnit: careOrganisation ? careWorkplace(need.personId, need.unitId) : employee?.department ?? remainingPass?.unit ?? need.role,
      targetRole: need.role,
      matchCandidates,
    });
    setSubPanelBrowseAll(false);
    setSubPanelOpen(true);
  }, [careAccessibleUnitIds, careCanStaff, careOrganisation, employees, focusPassForCandidates, remainingPasses]);

  const handleCreateResourceOrderForNeed = useCallback((need: ResourceNeed) => {
    if (careOrganisation && noReplacementKeys.has(`${need.personId}|${need.dateStr}`)) return;
    if ((!careCanManage && !careCanStaff) || (careOrganisation && !careAccessibleUnitIds.has(careItemUnitId(need) ?? ''))) return;
    setResourceNeedOrderTargetId(need.id);
    if (careOrganisation) {
      setResourceNeedDetail(need);
      setCareOrderDraftMessages([]);
    }
    setResourceOrderDialogState({
      personId: need.personId,
      personName: need.personName,
      role: need.role,
      dateStr: need.dateStr,
      shift: need.shift,
      resourceType: need.source === 'pass' ? 'extrapass' : 'vikarie',
      unitId: careItemUnitId(need), activities: need.activities, message: '',
    });
  }, [careAccessibleUnitIds, careCanManage, careCanStaff, careOrganisation, noReplacementKeys]);

  // ── Handlers: assign ──
  const openConfirm = useCallback((subs: SubstituteCandidate[], personId: string, dateStr: string, shift: Shift, fillType: 'substitute'|'extra', target?: Pick<SubPanelState, 'targetType'|'targetActivityId'|'targetActivityLabel'|'targetRemainingPassId'|'targetUnit'|'unitLocked'> & { directAssignment?: boolean }) => {
    if (careOrganisation && noReplacementKeys.has(`${personId}|${dateStr}`)) return;
    const employee = employees.find(item => item.id === personId);
    setConfirmState({
      substitutes: subs,
      targetPersonId: personId,
      targetDateStr: dateStr,
      targetShift: shift,
      fillType,
      ...target,
      unit: target?.targetUnit ?? employee?.department ?? SUBSTITUTE_UNITS[0].label,
      unitLocked: target?.unitLocked ?? isSchoolScenario(selectedOrganisation),
    });
  }, [careOrganisation, employees, noReplacementKeys, selectedOrganisation]);

  const handleCreateCandidateRequest = useCallback((
    selectedCandidates: SubstituteCandidate[],
    personId: string,
    dateStr: string,
    shift: Shift,
    fillType: 'substitute' | 'extra',
    targetPersonName?: string,
    targetRole?: string,
    ensureResourceNeed = false,
  ) => {
    if (selectedCandidates.length === 0) return;
    if (careOrganisation && noReplacementKeys.has(`${personId}|${dateStr}`)) return;
    const employee = employees.find(item => item.id === personId);
    if (careOrganisation && selectedCandidates.some(candidate => candidate.role !== (targetRole ?? employee?.role))) return;
    const remainingPass = remainingPasses.find(pass => pass.id === personId && pass.dateStr === dateStr);
    const linkedNeed = resourceNeeds.find(need => need.personId === personId && need.dateStr === dateStr && need.status !== 'Borttaget');
    const shouldCreateNeed = !linkedNeed && Boolean(employee || remainingPass) && (ensureResourceNeed || fillType === 'substitute');
    if (shouldCreateNeed) createResourceNeed(personId, dateStr, shift, RUNTIME_ABSENCE_REASONS[`${personId}|${dateStr}`], careOrganisation ? 'vakans' : RUNTIME_ABSENCE_SHIFTS[`${personId}|${dateStr}`] || remainingPass || fillType === 'substitute' ? 'vakans' : 'pass');
    const priorNeed = resourceNeeds.find(need => need.personId === personId && need.dateStr === dateStr);
    const needId = linkedNeed?.id ?? (shouldCreateNeed ? priorNeed?.id ?? `resource-need-${personId}|${dateStr}` : undefined);
    const resourceType: ResourceOrder['resourceType'] = fillType === 'extra' ? 'extrapass' : 'vikarie';
    const orderId = needId
      ? `resource-order-${needId}`
      : `candidate-request-${personId}-${dateStr}-${resourceType}-${Date.now()}`;
    const order: ResourceOrder = {
      id: orderId,
      personId,
      unitId: linkedNeed?.unitId,
      personName: targetPersonName ?? employee?.name ?? 'Pass kvar',
      role: targetRole ?? employee?.role ?? 'Förskola',
      dateStr,
      shift,
      resourceType,
      status: 'Förfrågan skickad',
      orderedBy: careOrganisation ? selectedCarePersona.name : 'Du',
      handledBy: careOrganisation ? selectedCarePersona.name : 'Lena Sjöberg',
      invitedSubstitutes: selectedCandidates.map(candidate => ({
        substituteId: candidate.id,
        name: candidate.name,
        role: candidate.role,
        response: 'Avvaktar',
      })),
    };
    setResourceOrders(current => current.some(existing => existing.id === orderId)
      ? current.map(existing => existing.id === orderId ? order : existing)
      : [...current, order]);
    if (needId) {
      updateLinkedNeedWorkflowStatus(orderId, 'Förfrågan skickad', order.handledBy);
      addResourceNeedActivity(needId, {
        type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
        text: 'Förfrågan skickad', detail: selectedCandidates.map(candidate => candidate.name).join(' · '),
      });
    }
    addOrderActivity(orderId, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: resourceType === 'extrapass' ? 'Förfrågan om extrapass skickad' : 'Förfrågan om vikarie skickad',
      detail: `${order.personName} · ${dateStr} · ${shift.start}–${shift.end} · ${selectedCandidates.map(candidate => candidate.name).join(' · ')}`,
    });
    addPassActivity(`${personId}|${dateStr}`, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: resourceType === 'extrapass' ? 'Förfrågan om extrapass skickad' : 'Förfrågan skickad',
      detail: selectedCandidates.map(candidate => candidate.name).join(' · '),
    });
    scheduleCandidateReply(order, needId);
    setResourceNeedAssignmentId(null);
    setSubPanelOpen(false);
  }, [addOrderActivity, addPassActivity, addResourceNeedActivity, careOrganisation, createResourceNeed, employees, noReplacementKeys, remainingPasses, resourceNeeds, scheduleCandidateReply, selectedCarePersona.name, updateLinkedNeedWorkflowStatus]);

  const handleDirectAssignFromPanel = useCallback((selectedIds: string[]) => {
    if (!careCanStaff) return;
    if (!subPanelState || selectedIds.length !== 1) return;
    const candidate = panelCandidates.find(item => item.id === selectedIds[0]);
    if (!candidate) return;
    const matchingNeed = subPanelState.fillType === 'substitute'
      ? resourceNeeds.find(need => need.personId === subPanelState.personId && need.dateStr === subPanelState.dateStr && need.status !== 'Borttaget')
      : undefined;
    setResourceNeedAssignmentId(matchingNeed?.id ?? null);
    openConfirm([candidate], subPanelState.personId, subPanelState.dateStr, subPanelState.shift, subPanelState.fillType, { ...subPanelState, directAssignment: true });
    setSubPanelOpen(false);
  }, [careCanStaff, openConfirm, panelCandidates, resourceNeeds, subPanelState]);

  const handleSendRequest = useCallback((selectedIds: string[]) => {
    if (!careCanStaff) return;
    if (selectedIds.length === 0) return;
    const requestedIds = isActivityTimelineScenario && !alwaysShowResourceNeeds ? selectedIds.slice(0, 1) : selectedIds;
    const subs = panelCandidates.filter(s => requestedIds.includes(s.id));
    if (subs.length === 0) return;
    if (!subPanelState) {
      setOpenRequestState({ substitutes: subs, dateStr: toDateStr(columns[0]?.date ?? new Date(TODAY_STR)), shift: { type: 'day', ...SHIFT_DEFS.day }, role: subs[0]?.role ?? SUBSTITUTE_ROLES[0]?.id ?? '', unit: careOrganisation ? careAccessibleUnits[0]?.name ?? '' : alwaysShowResourceNeeds ? HOSPITAL_ORGANISATION.unit : SUBSTITUTE_UNITS[0].label });
      setSubPanelOpen(false);
      return;
    }
    if (alwaysShowResourceNeeds) {
      const targetRole = subPanelState.targetRole ?? employees.find(employee => employee.id === subPanelState.personId)?.role ?? subPanelState.targetUnit;
      handleCreateCandidateRequest(subs, subPanelState.personId, subPanelState.dateStr, subPanelState.shift, subPanelState.fillType, subPanelState.targetPersonName, targetRole);
      return;
    }
    openConfirm(subs, subPanelState.personId, subPanelState.dateStr, subPanelState.shift, subPanelState.fillType, subPanelState);
    setSubPanelOpen(false);
  }, [alwaysShowResourceNeeds, careAccessibleUnits, careCanStaff, careOrganisation, handleCreateCandidateRequest, subPanelState, openConfirm, columns, employees, isActivityTimelineScenario, panelCandidates]);

  const handleSendSubstituteRequest = useCallback((substituteId: string) => {
    setSubstituteDetailState(null);
    setReturnToSubstitutePanel(false);
    handleSendRequest([substituteId]);
  }, [handleSendRequest]);

  const handleConfirmOpenRequest = useCallback((dateStr: string, shift: Shift, role: string, unit: string) => {
    if (!openRequestState || !careCanStaff || (careOrganisation && !careAccessibleUnitIds.has(unit))) return;
    if (alwaysShowResourceNeeds) {
      const orderId = `candidate-request-${dateStr}-${Date.now()}`;
      const order: ResourceOrder = {
        id: orderId,
        personId: careOrganisation ? CARE_STAFF_BY_UNIT.get(unit)?.[0]?.id ?? `open-request-${orderId}` : `open-request-${orderId}`,
        personName: careOrganisation ? CARE_UNIT_BY_ID.get(unit)?.name ?? unit : unit,
        role,
        dateStr,
        shift,
        resourceType: 'vikarie',
        status: 'Förfrågan skickad',
        orderedBy: 'Du',
        handledBy: careOrganisation ? selectedCarePersona.name : 'Lena Sjöberg',
        invitedSubstitutes: openRequestState.substitutes.map(candidate => ({
          substituteId: candidate.id,
          name: candidate.name,
          role: candidate.role,
          response: 'Avvaktar',
        })),
      };
      setResourceOrders(current => [...current, order]);
      addOrderActivity(orderId, {
        type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
        text: 'Förfrågan skickad till valda kandidater',
        detail: `${unit} · ${dateStr} · ${shift.start}–${shift.end} · ${order.invitedSubstitutes.map(candidate => candidate.name).join(' · ')}`,
      });
      scheduleCandidateReply(order);
      setOpenRequestState(null);
      setSubPanelOpen(false);
      return;
    }
    setOpenRequestState(null);
    setSubPanelOpen(false);
    window.alert(`Förfrågan skickad: ${role}, ${unit}, ${dateStr}, ${shift.start}–${shift.end}`);
  }, [addOrderActivity, alwaysShowResourceNeeds, careAccessibleUnitIds, careCanStaff, careOrganisation, openRequestState, scheduleCandidateReply, selectedCarePersona.name]);

  const handleConfirm = useCallback((_msg: string) => {
    if (!confirmState || !careCanStaff) return;
    if (careOrganisation && noReplacementKeys.has(`${confirmState.targetPersonId}|${confirmState.targetDateStr}`)) return;
    if (confirmState.targetRemainingPassId) {
      const substitute = confirmState.substitutes[0];
      if (!substitute) return;
      setRemainingPasses(previous => previous.map(pass => pass.id === confirmState.targetRemainingPassId
        ? { ...pass, assignedSubstituteId: substitute.id, assignedSubstituteName: substitute.name }
        : pass));
      setConfirmState(null);
      setSubPanelOpen(false);
      return;
    }
    if (confirmState.targetType === 'activity' && confirmState.targetActivityId) {
      const substitute = confirmState.substitutes[0];
      if (!substitute) return;
      setActivityFills(current => ({
        ...current,
        [confirmState.targetActivityId!]: {
          activityId: confirmState.targetActivityId!,
          dateStr: confirmState.targetDateStr,
          shift: confirmState.targetShift,
          substituteId: substitute.id,
          substituteName: substitute.name,
          substituteRole: substitute.role,
        },
      }));
      setConfirmState(null);
      setSubPanelOpen(false);
      return;
    }
    if (resourceNeedAssignmentId) {
      const need = resourceNeeds.find(item => item.id === resourceNeedAssignmentId);
      if (!need) return;
      const selectedNames = confirmState.substitutes.map(sub => sub.name).join(' · ');
      setFills(previous => [
        ...previous.filter(fill => !(fill.personId === need.personId && fill.dateStr === need.dateStr)),
        ...confirmState.substitutes.map(sub => ({
          personId: need.personId,
          dateStr: need.dateStr,
          fillType: 'substitute' as const,
          person: { name: sub.name, role: sub.role },
          substituteId: sub.id,
          shift: need.shift,
        })),
      ]);
      setResourceNeeds(previous => previous.map(item => item.id === need.id
        ? { ...item, status: 'Tillsatt' as const, workflowStatus: 'Tillsatt', assignedSubstituteId: confirmState.substitutes[0]?.id, assignedSubstituteName: confirmState.substitutes[0]?.name }
        : item));
      addResourceNeedActivity(need.id, {
        type: 'assignment', author: 'Du', initials: 'JV', time: 'Just nu',
        text: confirmState.substitutes.length === 1 ? 'Resursbehov tillsattes' : 'Resursbehov tillsattes med flera vikarier',
        detail: `${selectedNames} · ${need.shift.start}–${need.shift.end}`,
      });
      setResourceNeedAssignmentId(null);
      setConfirmState(null);
      setSubPanelOpen(false);
      return;
    }
    if (orderAssignment) {
      const selectedNames = confirmState.substitutes.map(sub => sub.name).join(' · ');
      setFills(previous => [
        ...previous.filter(fill => !(fill.personId === orderAssignment.personId && fill.dateStr === orderAssignment.dateStr)),
        ...confirmState.substitutes.map(sub => ({
          personId: orderAssignment.personId,
          dateStr: orderAssignment.dateStr,
          fillType: orderAssignment.resourceType === 'vikarie' ? 'substitute' as const : 'extra' as const,
          person: { name: sub.name, role: sub.role },
          substituteId: sub.id,
          shift: orderAssignment.shift,
        })),
      ]);
      setResourceOrders(previous => previous.map(item => item.id === orderAssignment.id
        ? { ...item, status: 'Tillsatt', acceptedSubstituteId: confirmState.substitutes[0]?.id }
        : item));
      const acceptedSubstitute = confirmState.substitutes[0];
      if (acceptedSubstitute) updateLinkedNeedAfterBooking(orderAssignment, acceptedSubstitute.id, acceptedSubstitute.name);
      addOrderActivity(orderAssignment.id, {
        type: 'assignment', author: 'Du', initials: 'JV', time: 'Just nu',
        text: confirmState.substitutes.length === 1 ? 'Vikarie vald' : 'Vikarier valda',
        detail: `${selectedNames} · ${orderAssignment.shift.start}–${orderAssignment.shift.end}`,
      });
      setOrderAssignment(null);
      setConfirmState(null);
      setSubPanelOpen(false);
      return;
    }
    const selectedSubstitutes = isActivityTimelineScenario ? confirmState.substitutes.slice(0, 1) : confirmState.substitutes;
    setFills(previous => [
      ...(isActivityTimelineScenario
        ? previous.filter(fill => !(fill.personId === confirmState.targetPersonId && fill.dateStr === confirmState.targetDateStr))
        : previous),
      ...selectedSubstitutes.map(sub => ({
        personId: confirmState.targetPersonId,
        dateStr: confirmState.targetDateStr,
        fillType: confirmState.fillType,
        person: { name: sub.name, role: sub.role },
        substituteId: sub.id,
        shift: confirmState.targetShift,
      })),
    ]);
    setConfirmState(null);
    setSubPanelOpen(false);
  }, [addOrderActivity, addResourceNeedActivity, careCanStaff, careOrganisation, confirmState, isActivityTimelineScenario, noReplacementKeys, orderAssignment, resourceNeedAssignmentId, resourceNeeds, updateLinkedNeedAfterBooking]);

  const handleCancelConfirm = useCallback(() => {
    setConfirmState(null);
    setResourceNeedAssignmentId(null);
  }, []);

  const handleSelectOrderCandidates = useCallback((candidateIds: string[]) => {
    if (!orderDetail || candidateIds.length === 0) return;
    const order = resourceOrders.find(item => item.id === orderDetail.id);
    if (!order) return;
    const selected = order.invitedSubstitutes.filter(invite => candidateIds.includes(invite.substituteId)).slice(0, isActivityTimelineScenario ? 1 : undefined);
    if (selected.length === 0) return;
    setFills(previous => [
      ...previous.filter(fill => !(fill.personId === order.personId && fill.dateStr === order.dateStr)),
      ...selected.map(invite => ({
        personId: order.personId,
        dateStr: order.dateStr,
        fillType: order.resourceType === 'vikarie' ? 'substitute' as const : 'extra' as const,
        person: { name: invite.name, role: invite.role },
        substituteId: invite.substituteId,
        shift: order.shift,
      })),
    ]);
    setResourceOrders(previous => previous.map(item => item.id === order.id
      ? { ...item, status: 'Tillsatt', acceptedSubstituteId: selected[0].substituteId }
      : item));
    updateLinkedNeedAfterBooking(order, selected[0].substituteId, selected[0].name);
    addOrderActivity(order.id, {
      type: 'assignment', author: 'Du', initials: 'JV', time: 'Just nu',
      text: selected.length === 1 ? 'Vikarie vald' : 'Vikarier valda',
      detail: `${selected.map(invite => invite.name).join(' · ')} · ${order.shift.start}–${order.shift.end}`,
    });
  }, [orderDetail, resourceOrders, addOrderActivity, isActivityTimelineScenario, updateLinkedNeedAfterBooking]);

  // ── Handlers: shift detail dialog ──
  const handleOpenDetail = useCallback((
    empId: string, empName: string, empRole: string,
    dateStr: string, shift: Shift, color: ColorScheme,
  ) => {
    setSubPanelOpen(false);
    setSubPanelBrowseAll(false);
    setSubPanelState(null);
    setDetailState({ empId, empName, empRole, dateStr, shift, color });
  }, []);

  const handleCloseDetail = useCallback(() => setDetailState(null), []);

  // A feedback link refers to the dialog type, not to a named person or pass.
  // Open a representative instance so a shared comment is visible immediately.
  const initialFeedbackDialogOpenedRef = useRef(false);
  useEffect(() => {
    if (initialFeedbackDialogOpenedRef.current || !feedbackDialog) return;
    if (feedbackDialog === 'employee-detail' && employees[0]) {
      setPersonDetailId(employees[0].id);
    } else if (feedbackDialog === 'pass-detail') {
      const days = Array.from({ length: 7 }, (_, index) => {
        const date = new Date(viewStart);
        date.setDate(date.getDate() + index);
        return date;
      });
      const match = days.flatMap(date => employees.map(employee => ({ employee, date, shift: getScheduleShift(employee.id, date, 'alla') })))
        .find(item => item.shift);
      if (!match?.shift) return;
      setDetailState({ empId: match.employee.id, empName: match.employee.name, empRole: match.employee.role,
        dateStr: toDateStr(match.date), shift: match.shift, color: 'normal' });
    } else if (feedbackDialog === 'resource-need-detail') {
      if (!resourceNeeds[0]) return;
      setResourceNeedDetail(resourceNeeds[0]);
    } else if (feedbackDialog === 'order-detail') {
      if (!resourceOrders[0]) return;
      setOrderDetail(resourceOrders[0]);
    } else if (feedbackDialog === 'candidate-detail') {
      if (!panelCandidates[0]) return;
      setSubstituteDetailState({ substituteId: panelCandidates[0].id, dateStr: toDateStr(viewStart) });
    } else return;
    initialFeedbackDialogOpenedRef.current = true;
  }, [employees, feedbackDialog, getScheduleShift, panelCandidates, resourceNeeds, resourceOrders, viewStart]);

  const openSicknessDialog = useCallback((personId: string, dateStr: string) => {
    const employee = employees.find(emp => emp.id === personId);
    const shift = getScheduleShift(personId, parseDate(dateStr), 'alla');
    if (!employee || !shift) return;
    setAbsenceDialogState({
      personId,
      personName: employee.name,
      dateStr,
      shift,
      startDate: dateStr,
      endDate: dateStr,
      startTime: shift.start,
      endTime: shift.end,
      reason: 'Sjuk',
    });
  }, [employees, getScheduleShift]);

  const handleUpdatePassTime = useCallback((start: string, end: string) => {
    if (!detailState || !start || !end || (start === detailState.shift.start && end === detailState.shift.end)) return;
    const key = `${detailState.empId}|${detailState.dateStr}`;
    const previousShift = detailState.shift;
    const updatedShift = { ...previousShift, start, end };
    if (RUNTIME_ABSENCE_SHIFTS[key]) RUNTIME_ABSENCE_SHIFTS[key] = updatedShift;
    else RUNTIME_SHIFT_OVERRIDES[key] = updatedShift;
    setDetailState(current => current ? { ...current, shift: updatedShift } : current);
    setResourceOrders(current => current.map(order => order.personId === detailState.empId && order.dateStr === detailState.dateStr
      ? { ...order, shift: updatedShift }
      : order));
    addPassActivity(key, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu', text: 'Passtid ändrades',
      detail: `${previousShift.start}–${previousShift.end} → ${start}–${end}`,
    });
    setAbsenceVersion(version => version + 1);
  }, [addPassActivity, detailState]);

  // ── Context-menu actions ──
  const handleOpenResourceOrderDialog = useCallback((target: NonNullable<typeof ctxRef.current>) => {
    if (!careCanManage && !careCanStaff) return;
    if (careOrganisation && noReplacementKeys.has(`${target.personId}|${target.dateStr}`)) return;
    const employee = employees.find(emp => emp.id === target.personId);
    const remainingPass = remainingPasses.find(pass => pass.id === target.personId && pass.dateStr === target.dateStr);
    const shift = remainingPass?.shift ?? getScheduleShift(target.personId, parseDate(target.dateStr), 'alla');
    if ((!employee && !remainingPass) || !shift) return;
    const staffingShift = careOrganisation ? getAbsenceStaffingShift(target.personId, target.dateStr, shift) : shift;
    const linkedNeed = resourceNeedPrototype
      ? resourceNeeds.find(need => need.personId === target.personId && need.dateStr === target.dateStr && need.status !== 'Borttaget')
      : undefined;
    setResourceNeedOrderTargetId(linkedNeed?.id ?? null);
    if (careOrganisation) {
      setResourceNeedDetail(linkedNeed ?? null);
      setCareOrderDraftMessages([]);
    }

    setResourceOrderDialogState({
      personId: target.personId,
      personName: employee?.name ?? 'Pass kvar',
      role: employee?.role ?? remainingPass?.unit ?? 'Förskola',
      dateStr: target.dateStr,
      shift: staffingShift,
      resourceType: target.type === 'normal' ? 'extrapass' : 'vikarie',
      unitId: linkedNeed?.unitId ?? CARE_STAFF_POSITION.get(target.personId)?.unitId,
      activities: linkedNeed?.activities ?? getCellActivities(target.personId, parseDate(target.dateStr)),
      message: '',
    });
  }, [careCanManage, careCanStaff, careOrganisation, employees, getCellActivities, getScheduleShift, noReplacementKeys, remainingPasses, resourceNeedPrototype, resourceNeeds]);

  const handleConfirmResourceOrder = useCallback((orderedShift: Shift, msg: string) => {
    if (!resourceOrderDialogState || (!careCanManage && !careCanStaff)) return;
    const { personId, personName, role, dateStr, resourceType } = resourceOrderDialogState;
    if (careOrganisation && noReplacementKeys.has(`${personId}|${dateStr}`)) return;
    if (resourceNeedOrderTargetId) {
      const need = resourceNeeds.find(item => item.id === resourceNeedOrderTargetId);
      if (!need) return;
      const needs = careOrganisation && need.seriesId
        ? resourceNeeds.filter(item => item.seriesId === need.seriesId && item.status !== 'Borttaget') : [need];
      const newOrders: ResourceOrder[] = needs.map(item => ({
        id: `resource-order-${item.id}`, personId: item.personId, unitId: item.unitId,
        personName: item.personName, role: item.role, dateStr: item.dateStr,
        shift: item.id === need.id ? orderedShift : item.shift, resourceType: item.source === 'pass' ? 'extrapass' : 'vikarie',
        status: 'Beställd', orderedBy: careOrganisation ? selectedCarePersona.name : 'Maja Andersson',
        handledBy: careOrganisation ? 'Central bemanning' : 'Lena Sjöberg', invitedSubstitutes: [],
      }));
      setResourceOrders(previous => {
        const byId = new Map(previous.map(order => [order.id, order]));
        newOrders.forEach(order => byId.set(order.id, order));
        return [...byId.values()];
      });
      newOrders.forEach((order, index) => {
        const item = needs[index];
        updateLinkedNeedWorkflowStatus(order.id, 'Beställd', order.handledBy);
        addResourceNeedActivity(item.id, { type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
          text: 'Resurs beställd', detail: `${item.personName} · ${item.dateStr} · ${order.shift.start}–${order.shift.end}` });
        addOrderActivity(order.id, { type: 'system', author: 'Du', initials: 'JV', time: 'Just nu',
          text: 'Beställningen skapades från ett resursbehov', detail: `${item.personName} · ${item.dateStr} · ${order.shift.start}–${order.shift.end}` });
        if (msg.trim()) addOrderActivity(order.id, { type: 'message', author: selectedCarePersona.name,
          initials: initialsFromName(selectedCarePersona.name), time: 'Just nu', text: msg.trim(), isCurrentUser: true });
      });
      setResourceNeedOrderTargetId(null);
      setResourceOrderDialogState(null);
      return;
    }
    if (careOrganisation) {
      const needId = `resource-need-${personId}|${dateStr}`;
      const need: ResourceNeed = {
        id: needId, personId, unitId: resourceOrderDialogState.unitId, personName, role, dateStr,
        shift: orderedShift, activities: resourceOrderDialogState.activities,
        source: RUNTIME_ABSENCE_SHIFTS[`${personId}|${dateStr}`] ? 'frånvaro' : 'pass',
        reason: RUNTIME_ABSENCE_REASONS[`${personId}|${dateStr}`], status: 'Öppet',
        createdBy: selectedCarePersona.name, handledBy: 'Central bemanning',
      };
      const orderId = `resource-order-${needId}`;
      const order: ResourceOrder = {
        id: orderId, personId, unitId: need.unitId, personName, role, dateStr,
        shift: orderedShift, activities: need.activities, resourceType, status: 'Beställd',
        orderedBy: selectedCarePersona.name, handledBy: 'Central bemanning', invitedSubstitutes: [],
      };
      setResourceNeeds(current => [...current.filter(item => item.id !== needId), need]);
      setResourceOrders(current => [...current.filter(item => item.id !== orderId), order]);
      addResourceNeedActivity(needId, { type: 'status', author: selectedCarePersona.name,
        initials: initialsFromName(selectedCarePersona.name), time: 'Just nu', text: 'Resursbehov skapat och beställt' });
      addOrderActivity(orderId, { type: 'system', author: selectedCarePersona.name,
        initials: initialsFromName(selectedCarePersona.name), time: 'Just nu', text: 'Beställningen skapades',
        detail: `${personName} · ${dateStr} · ${orderedShift.start}–${orderedShift.end}` });
      if (msg.trim()) addOrderActivity(orderId, { type: 'message', author: selectedCarePersona.name,
        initials: initialsFromName(selectedCarePersona.name), time: 'Just nu', text: msg.trim(), isCurrentUser: true });
      careOrderDraftMessages.forEach(activity => addOrderActivity(orderId, activity));
      setResourceNeedDetail(need);
      setResourceOrderDialogState(null);
      setCareOrderDraftMessages([]);
      return;
    }
    const id = `${personId}-${dateStr}-${resourceType}`;
    setResourceOrders(previous => {
      if (previous.some(order => order.id === id)) return previous;
      return [...previous, {
        id,
        personId,
        personName,
        role,
        dateStr,
        shift: orderedShift,
        resourceType,
        status: 'Beställd',
        orderedBy: careOrganisation ? selectedCarePersona.name : 'Maja Andersson',
        handledBy: careOrganisation ? 'Central bemanning' : 'Lena Sjöberg',
        invitedSubstitutes: [],
      }];
    });
    addOrderActivity(id, {
      type: 'system', author: 'Du', initials: 'JV', time: 'Just nu',
      text: 'Beställningen skapades', detail: `${personName} · ${dateStr} · ${orderedShift.start}–${orderedShift.end}`,
    });
    setResourceOrderDialogState(null);
  }, [addOrderActivity, addResourceNeedActivity, careCanManage, careCanStaff, careOrganisation, careOrderDraftMessages, noReplacementKeys, resourceNeedOrderTargetId, resourceNeedPrototype, resourceNeeds, resourceOrderDialogState, selectedCarePersona.name, updateLinkedNeedWorkflowStatus]);

  const handleCancelResourceOrder = useCallback(() => {
    setResourceOrderDialogState(null);
    setResourceNeedOrderTargetId(null);
    setCareOrderDraftMessages([]);
  }, []);

  const handleUpdateOrderTime = useCallback((orderId: string, start: string, end: string) => {
    const order = resourceOrders.find(item => item.id === orderId);
    if (!order || !start || !end || (start === order.shift.start && end === order.shift.end)) return;
    setResourceOrders(previous => previous.map(item => item.id === orderId ? { ...item, shift: { ...item.shift, start, end } } : item));
    addOrderActivity(orderId, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu', text: 'Passtid ändrades',
      detail: `${order.shift.start}–${order.shift.end} → ${start}–${end}`,
    });
  }, [resourceOrders, addOrderActivity]);

  const handleSaveCareStaffingDetails = useCallback((id: string, isOrder: boolean, value: NewCareVacancyInput) => {
    if (!careOrganisation || !(careCanAssess || careCanManage || careCanStaff) || !careAccessibleUnitIds.has(value.unitId)) return;
    const order = isOrder ? resourceOrders.find(item => item.id === id)
      : resourceOrders.find(item => item.id === `resource-order-${id}`);
    const need = isOrder ? resourceNeeds.find(item => `resource-order-${item.id}` === id)
      : resourceNeeds.find(item => item.id === id);
    if (!order && !need) return;
    const before = careStaffingInput(need ?? order!);
    if (JSON.stringify(before) === JSON.stringify(value)) return;
    const needsReview = need?.status === 'Tillsatt' || order?.status === 'Tillsatt'
      || Boolean(need?.assignedSubstituteId || order?.acceptedSubstituteId);
    if (need) setResourceNeeds(current => current.map(item => item.id === need.id ? {
      ...item, unitId: value.unitId, role: value.role, dateStr: value.dateStr, shift: value.shift,
      sourceDateStr: item.source === 'vakans' ? item.sourceDateStr : item.sourceDateStr ?? item.dateStr,
      activities: value.activities.map((activity, index) => ({ ...activity,
        id: item.activities?.[index]?.id ?? `${item.id}-activity-${index + 1}`,
        employeeId: item.personId, dateStr: value.dateStr })),
      assignmentNeedsReview: item.assignmentNeedsReview || needsReview,
      assignmentOriginalDateStr: needsReview ? item.assignmentOriginalDateStr ?? item.dateStr : item.assignmentOriginalDateStr,
    } : item));
    if (order) setResourceOrders(current => current.map(item => item.id === order.id ? {
      ...item, unitId: value.unitId, role: value.role, dateStr: value.dateStr, shift: value.shift,
      activities: value.activities.map((activity, index) => ({ ...activity,
        id: item.activities?.[index]?.id ?? `${item.id}-activity-${index + 1}`,
        employeeId: item.personId, dateStr: value.dateStr })),
      assignmentNeedsReview: item.assignmentNeedsReview || needsReview,
      assignmentOriginalDateStr: needsReview ? item.assignmentOriginalDateStr ?? item.dateStr : item.assignmentOriginalDateStr,
    } : item));
    const detail = `${careWorkplace((need ?? order!).personId, before.unitId)} · ${before.dateStr} ${before.shift.start}–${before.shift.end} · ${before.role} → ${careWorkplace((need ?? order!).personId, value.unitId)} · ${value.dateStr} ${value.shift.start}–${value.shift.end} · ${value.role}. Aktiviteter: ${value.activities.map(activity => `${activity.label} ${activity.start}–${activity.end}`).join(', ') || 'inga'}.${needsReview ? ' Tillsättningen behöver bekräftas på nytt.' : ''}`;
    const activity: Omit<CaseActivity, 'id'> = { type: 'status', author: selectedCarePersona.name,
      initials: initialsFromName(selectedCarePersona.name), time: 'Just nu', text: 'Bemanningsuppgifter ändrades', detail };
    if (need) addResourceNeedActivity(need.id, activity);
    if (order) addOrderActivity(order.id, activity);
  }, [addOrderActivity, addResourceNeedActivity, careAccessibleUnitIds, careCanAssess, careCanManage, careCanStaff, careOrganisation, resourceNeeds, resourceOrders, selectedCarePersona.name]);

  const handleConfirmCareAssignment = useCallback((id: string, isOrder: boolean) => {
    if (!careOrganisation || !careCanStaff) return;
    const orderId = isOrder ? id : `resource-order-${id}`;
    const needId = isOrder ? id.replace(/^resource-order-/, '') : id;
    const need = resourceNeeds.find(item => item.id === needId);
    const order = resourceOrders.find(item => item.id === orderId);
    const item = need ?? order;
    const substituteId = need?.assignedSubstituteId ?? order?.acceptedSubstituteId;
    if (!item || !substituteId || !(need?.assignmentNeedsReview || order?.assignmentNeedsReview)) return;
    const originalDate = need?.assignmentOriginalDateStr ?? order?.assignmentOriginalDateStr ?? item.dateStr;
    setFills(current => current.map(fill => fill.personId === item.personId && fill.dateStr === originalDate && fill.substituteId === substituteId
      ? { ...fill, dateStr: item.dateStr, shift: item.shift }
      : fill));
    setResourceNeeds(current => current.map(entry => entry.id === needId ? { ...entry, assignmentNeedsReview: false, assignmentOriginalDateStr: undefined } : entry));
    setResourceOrders(current => current.map(entry => entry.id === orderId ? { ...entry, assignmentNeedsReview: false, assignmentOriginalDateStr: undefined } : entry));
    const activity: Omit<CaseActivity, 'id'> = { type: 'assignment', author: selectedCarePersona.name,
      initials: initialsFromName(selectedCarePersona.name), time: 'Just nu', text: 'Tillsättningen bekräftades efter ändringen' };
    if (resourceNeeds.some(item => item.id === needId)) addResourceNeedActivity(needId, activity);
    if (resourceOrders.some(item => item.id === orderId)) addOrderActivity(orderId, activity);
  }, [addOrderActivity, addResourceNeedActivity, careCanStaff, careOrganisation, resourceNeeds, resourceOrders, selectedCarePersona.name]);

  const handlePersonReportSick = useCallback((dateStr: string) => {
    if (!personDetailEmployee) return;
    openSicknessDialog(personDetailEmployee.id, dateStr);
    setPersonDetailId(null);
  }, [openSicknessDialog, personDetailEmployee]);

  const handleShowPersonInSchedule = useCallback(() => {
    if (!personDetailEmployee) return;
    setTextFilter(personDetailEmployee.name);
    setActiveView('schema');
    setPersonDetailId(null);
  }, [personDetailEmployee]);

  const handleAssignOrderSubstitute = useCallback((substitute: SubstituteCandidate) => {
    if (!orderAssignment) return;
    const order = orderAssignment;
    setFills(previous => [
      ...previous.filter(fill => !(fill.personId === order.personId && fill.dateStr === order.dateStr)),
      { personId: order.personId, dateStr: order.dateStr, fillType: order.resourceType === 'vikarie' ? 'substitute' : 'extra', person: { name: substitute.name, role: substitute.role }, substituteId: substitute.id, shift: order.shift },
    ]);
    setResourceOrders(previous => previous.map(item => item.id === order.id ? { ...item, status: 'Tillsatt', acceptedSubstituteId: substitute.id } : item));
    updateLinkedNeedAfterBooking(order, substitute.id, substitute.name);
    addOrderActivity(order.id, { type: 'assignment', author: 'Du', initials: 'JV', time: 'Just nu', text: 'Vikarie vald', detail: `${substitute.name} · ${order.shift.start}–${order.shift.end}` });
    setOrderAssignment(null);
  }, [orderAssignment, addOrderActivity, updateLinkedNeedAfterBooking]);

  const handleOrderAction = useCallback((orderId: string, action: OrderContextAction) => {
    const order = resourceOrders.find(item => item.id === orderId);
    if (!order) return;
    if (careOrganisation && (!careCanStaff || !careAccessibleUnitIds.has(careItemUnitId(order) ?? ''))) return;
    const handler = careOrganisation ? selectedCarePersona.name : 'Lena Sjöberg';
    const handlerInitials = careOrganisation ? initialsFromName(handler) : 'LS';

    if (action.id === 'cancel-order') {
      setResourceOrders(previous => previous.map(item => item.id === orderId ? { ...item, status: 'Avbruten' } : item));
      updateLinkedNeedWorkflowStatus(orderId, undefined);
      const needId = order.id.startsWith('resource-order-') ? order.id.slice('resource-order-'.length) : '';
      if (resourceNeeds.some(need => need.id === needId)) addResourceNeedActivity(needId, {
        type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
        text: 'Beställningen avbröts', detail: 'Resursbehovet är öppet för ny hantering.',
      });
      addOrderActivity(orderId, { type: 'status', author: 'Du', initials: 'JV', time: 'Just nu', text: 'Beställningen avbröts', detail: `${order.personName} · ${order.dateStr}` });
      return;
    }

    if (action.id === 'start-processing') {
      setResourceOrders(previous => previous.map(item => item.id === orderId ? { ...item, status: 'Under behandling', handledBy: handler } : item));
      updateLinkedNeedWorkflowStatus(orderId, 'Under behandling', handler);
      addOrderActivity(orderId, { type: 'status', author: handler, initials: handlerInitials, time: 'Just nu', text: 'Behandling påbörjad', detail: 'Beställningen har tagits över för handläggning.' });
      return;
    }

    if (action.id === 'send-order') {
      const invites = careOrganisation ? careInvitesForRole(order.role) : resourceNeedPrototype
        ? DEFAULT_ORDER_INVITES.map(invite => ({ ...invite, response: 'Avvaktar' as const, responseText: undefined }))
        : DEFAULT_ORDER_INVITES.map(invite => ({ ...invite }));
      const sentOrder: ResourceOrder = { ...order, status: 'Förfrågan skickad', handledBy: handler, invitedSubstitutes: invites };
      setResourceOrders(previous => previous.map(item => item.id === orderId
        ? sentOrder
        : item));
      updateLinkedNeedWorkflowStatus(orderId, 'Förfrågan skickad', handler);
      addOrderActivity(orderId, { type: 'status', author: handler, initials: handlerInitials, time: 'Just nu', text: 'Förfrågan skickad till vikarier', detail: invites.map(invite => invite.name).join(' · ') });
      const needId = orderId.startsWith('resource-order-') ? orderId.slice('resource-order-'.length) : undefined;
      scheduleCandidateReply(sentOrder, needId && resourceNeeds.some(need => need.id === needId) ? needId : undefined);
      const responseItems: CaseActivityResponse[] = invites.map((invite): CaseActivityResponse => ({
        id: invite.substituteId,
        name: invite.name,
        role: invite.role,
        response: invite.response === 'Tillgänglig' ? 'Ja' : invite.response === 'Kan inte' ? 'Nej' : resourceNeedPrototype ? 'Inget svar' : 'Kanske',
        detail: invite.responseText,
      }));
      addOrderActivity(orderId, {
        type: 'system', author: 'Systemet', initials: 'S', time: 'Just nu',
        text: `Förfrågan skickad till ${responseItems.length} vikarier`,
        detail: 'Svar från vikarier samlade i en gemensam post.',
        responseGroup: { responses: responseItems },
      });
      return;
    }

    if (action.id === 'approve-response' && action.substituteId) {
      const invite = order.invitedSubstitutes.find(item => item.substituteId === action.substituteId);
      if (!invite || invite.response !== 'Tillgänglig') return;
      setFills(previous => [
        ...previous.filter(fill => !(fill.personId === order.personId && fill.dateStr === order.dateStr)),
        {
          personId: order.personId,
          dateStr: order.dateStr,
          fillType: order.resourceType === 'vikarie' ? 'substitute' : 'extra',
          person: { name: invite.name, role: invite.role },
          substituteId: invite.substituteId,
          shift: order.shift,
        },
      ]);
      setResourceOrders(previous => previous.map(item => item.id === orderId
        ? { ...item, status: 'Tillsatt', acceptedSubstituteId: invite.substituteId }
        : item));
      updateLinkedNeedAfterBooking(order, invite.substituteId, invite.name);
      addOrderActivity(orderId, { type: 'assignment', author: 'Du', initials: 'JV', time: 'Just nu', text: 'Vikarie vald', detail: `${invite.name} · ${order.shift.start}–${order.shift.end}` });
    }
  }, [resourceOrders, resourceNeeds, addOrderActivity, addResourceNeedActivity, careAccessibleUnitIds, careCanStaff, careOrganisation, scheduleCandidateReply, selectedCarePersona.name, updateLinkedNeedAfterBooking, updateLinkedNeedWorkflowStatus, resourceNeedPrototype]);

  const handleRegisterOrderResponses = useCallback((orderId: string) => {
    const order = resourceOrders.find(item => item.id === orderId);
    if (!order || order.status !== 'Förfrågan skickad' || !careCanStaff) return;
    const invites = careOrganisation ? careInvitesForRole(order.role, true) : DEFAULT_ORDER_INVITES.map(invite => ({ ...invite }));
    setResourceOrders(previous => previous.map(item => item.id === orderId
      ? { ...item, status: 'Besvarad', invitedSubstitutes: invites }
      : item));
    updateLinkedNeedWorkflowStatus(orderId, 'Besvarad');
    addOrderActivity(orderId, {
      type: 'status', author: 'Systemet', initials: 'S', time: 'Just nu',
      text: 'Svar mottagna från vikarier', detail: invites.map(invite => `${invite.name}: ${invite.response}`).join(' · '),
      responseGroup: { responses: invites.map(invite => ({
        id: invite.substituteId,
        name: invite.name,
        role: invite.role,
        response: invite.response === 'Tillgänglig' ? 'Ja' : invite.response === 'Kan inte' ? 'Nej' : 'Kanske',
        detail: invite.responseText,
      })) },
    });
    invites.filter(invite => invite.response !== 'Avvaktar').forEach(invite => {
      const responseMessage = {
        type: 'message' as const,
        author: invite.name,
        initials: initialsFromName(invite.name),
        time: 'Just nu',
        text: invite.responseText ?? (invite.response === 'Tillgänglig' ? 'Jag kan ta passet.' : 'Jag kan inte ta passet.'),
        detail: `Svar på förfrågan · ${order.personName} · ${order.dateStr}`,
      };
      addOrderActivity(orderId, responseMessage);
      addSubstituteActivity(invite.substituteId, responseMessage);
    });
    const needId = order.id.startsWith('resource-order-') ? order.id.slice('resource-order-'.length) : '';
    markMessageEntitiesUnread([
      `pass:${order.personId}|${order.dateStr}`,
      `person:${order.personId}`,
      ...(resourceNeeds.some(need => need.id === needId) ? [`need:${needId}`] : []),
    ]);
    if (resourceNeeds.some(need => need.id === needId)) addResourceNeedActivity(needId, {
      type: 'status', author: 'Systemet', initials: 'S', time: 'Just nu',
      text: 'Svar mottagna på beställningen', detail: 'Resursbehovet inväntar att vikarie väljs.',
    });
  }, [addOrderActivity, addResourceNeedActivity, addSubstituteActivity, careCanStaff, careOrganisation, markMessageEntitiesUnread, resourceNeeds, resourceOrders, updateLinkedNeedWorkflowStatus]);

  const handleMoveOrderOnBoard = useCallback((orderId: string, status: ResourceOrderStatus) => {
    if (status === 'Tillsatt' || status === 'Avbruten' || !careCanStaff) return;
    const order = resourceOrders.find(item => item.id === orderId);
    if (!order || order.status === 'Tillsatt' || order.status === status) return;
    const invites = careOrganisation && (status === 'Besvarad' || status === 'Förfrågan skickad')
      ? careInvitesForRole(order.role, status === 'Besvarad')
      : status === 'Besvarad'
      ? DEFAULT_ORDER_INVITES.map(invite => ({ ...invite }))
      : status === 'Förfrågan skickad'
        ? DEFAULT_ORDER_INVITES.map(invite => ({ ...invite, response: 'Avvaktar' as const, responseText: undefined }))
        : [];
    setResourceOrders(previous => previous.map(item => item.id === orderId
      ? { ...item, status, invitedSubstitutes: invites }
      : item));
    if (status === 'Förfrågan skickad') scheduleCandidateReply({ ...order, status, invitedSubstitutes: invites });
    updateLinkedNeedWorkflowStatus(orderId, status);
    const activityText: Record<Exclude<ResourceOrderStatus, 'Tillsatt' | 'Avbruten'>, string> = {
      'Beställd': 'Beställningen återfördes till beställd',
      'Under behandling': 'Behandling påbörjad',
      'Förfrågan skickad': 'Förfrågan skickad',
      'Besvarad': 'Svar mottagna från vikarier',
    };
    addOrderActivity(orderId, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: activityText[status], detail: `Status ändrad till ${status} · Hanteras av ${order.handledBy}`,
    });
    const needId = order.id.startsWith('resource-order-') ? order.id.slice('resource-order-'.length) : '';
    if (resourceNeeds.some(need => need.id === needId)) addResourceNeedActivity(needId, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: `Beställningen flyttades till ${status}`, detail: `Hanteras av ${order.handledBy}`,
    });
  }, [addOrderActivity, addResourceNeedActivity, careCanStaff, careOrganisation, resourceNeeds, resourceOrders, scheduleCandidateReply, updateLinkedNeedWorkflowStatus]);

  const handleMoveNeedOnBoard = useCallback((needId: string, status: ResourceOrderStatus) => {
    if (status === 'Tillsatt' || status === 'Avbruten' || (!careCanManage && !careCanStaff)) return;
    if (careOrganisation && !careCanStaff && status !== 'Beställd') return;
    const need = resourceNeeds.find(item => item.id === needId);
    if (!need || need.status === 'Borttaget' || need.status === 'Tillsatt') return;
    if (careOrganisation && !careAccessibleUnitIds.has(careItemUnitId(need) ?? '')) return;
    const id = `resource-order-${need.id}`;
    const existingOrder = resourceOrders.find(order => order.id === id);
    const invites = careOrganisation && (status === 'Besvarad' || status === 'Förfrågan skickad')
      ? careInvitesForRole(need.role, status === 'Besvarad')
      : status === 'Besvarad'
      ? DEFAULT_ORDER_INVITES.map(invite => ({ ...invite }))
      : status === 'Förfrågan skickad'
        ? DEFAULT_ORDER_INVITES.map(invite => ({ ...invite, response: 'Avvaktar' as const, responseText: undefined }))
        : [];
    const order: ResourceOrder = {
      id,
      personId: need.personId,
      unitId: need.unitId,
      personName: need.personName,
      role: need.role,
      dateStr: need.dateStr,
      shift: need.shift,
      resourceType: 'vikarie',
      status,
      orderedBy: existingOrder?.orderedBy ?? (careOrganisation ? selectedCarePersona.name : 'Maja Andersson'),
      handledBy: existingOrder?.handledBy ?? need.handledBy,
      invitedSubstitutes: invites,
    };
    setResourceOrders(previous => existingOrder
      ? previous.map(item => item.id === id ? order : item)
      : [...previous, order]);
    if (status === 'Förfrågan skickad') scheduleCandidateReply(order, need.id);
    updateLinkedNeedWorkflowStatus(id, status, order.handledBy);
    const activityText: Record<Exclude<ResourceOrderStatus, 'Tillsatt' | 'Avbruten'>, string> = {
      'Beställd': 'Resurs beställd',
      'Under behandling': 'Behandling påbörjad',
      'Förfrågan skickad': 'Förfrågan skickad',
      'Besvarad': 'Svar mottagna från vikarier',
    };
    addResourceNeedActivity(need.id, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: activityText[status], detail: `${need.personName} · ${need.dateStr} · ${need.shift.start}–${need.shift.end}`,
    });
    addOrderActivity(id, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: activityText[status], detail: `Resursbehovet flyttades till ${status} · Hanteras av ${order.handledBy}`,
    });
  }, [addOrderActivity, addResourceNeedActivity, careAccessibleUnitIds, careCanManage, careCanStaff, careOrganisation, resourceNeeds, resourceOrders, scheduleCandidateReply, selectedCarePersona.name, updateLinkedNeedWorkflowStatus]);

  const handleReturnOrderToNeed = useCallback((orderId: string) => {
    if (!careCanManage && !careCanStaff) return;
    const order = resourceOrders.find(item => item.id === orderId);
    const needId = order?.id.startsWith('resource-order-') ? order.id.slice('resource-order-'.length) : '';
    const need = resourceNeeds.find(item => item.id === needId);
    if (!order || !need || order.status === 'Tillsatt') return;
    setResourceOrders(previous => previous.map(item => item.id === orderId ? { ...item, status: 'Avbruten' } : item));
    setResourceNeeds(previous => previous.map(item => item.id === needId
      ? { ...item, status: 'Öppet', workflowStatus: undefined, assignedSubstituteId: undefined, assignedSubstituteName: undefined }
      : item));
    updateLinkedNeedWorkflowStatus(orderId, undefined);
    addOrderActivity(orderId, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: 'Beställningen avbröts', detail: 'Resursbehovet återfördes till kolumnen Resursbehov.',
    });
    addResourceNeedActivity(needId, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: 'Resursbehovet återöppnades', detail: 'Beställningen avbröts och behovet kan beställas på nytt.',
    });
  }, [addOrderActivity, addResourceNeedActivity, careCanManage, careCanStaff, resourceNeeds, resourceOrders, updateLinkedNeedWorkflowStatus]);

  const handleTakeBackNeed = useCallback((needId: string) => {
    if (!careCanManage) return;
    const need = resourceNeeds.find(item => item.id === needId);
    if (!need || need.status === 'Tillsatt') return;
    setResourceNeeds(previous => previous.map(item => item.id === needId ? { ...item, handledBy: 'Maja Andersson' } : item));
    const orderId = `resource-order-${needId}`;
    const linkedOrder = resourceOrders.find(order => order.id === orderId && order.status !== 'Avbruten');
    if (linkedOrder && linkedOrder.status !== 'Tillsatt') {
      setResourceOrders(previous => previous.map(order => order.id === orderId ? { ...order, handledBy: 'Maja Andersson' } : order));
      addOrderActivity(orderId, {
        type: 'status', author: 'Maja Andersson', initials: 'MA', time: 'Just nu',
        text: 'Beställaren tog tillbaka kontrollen', detail: 'Beställningen hanteras åter av beställaren.',
      });
    }
    addResourceNeedActivity(needId, {
      type: 'status', author: 'Maja Andersson', initials: 'MA', time: 'Just nu',
      text: 'Beställaren tog tillbaka kontrollen', detail: 'Resursbehovet hanteras åter av beställaren.',
    });
  }, [addOrderActivity, addResourceNeedActivity, careCanManage, resourceNeeds, resourceOrders]);

  const handleTakeBackOrder = useCallback((orderId: string) => {
    if (!careCanStaff) return;
    const order = resourceOrders.find(item => item.id === orderId);
    if (!order || order.status === 'Tillsatt') return;
    setResourceOrders(previous => previous.map(item => item.id === orderId ? { ...item, handledBy: 'Maja Andersson' } : item));
    addOrderActivity(orderId, {
      type: 'status', author: 'Maja Andersson', initials: 'MA', time: 'Just nu',
      text: 'Beställaren tog tillbaka kontrollen', detail: 'Beställningen hanteras åter av beställaren.',
    });
    const needId = order.id.startsWith('resource-order-') ? order.id.slice('resource-order-'.length) : '';
    if (resourceNeeds.some(need => need.id === needId)) {
      setResourceNeeds(previous => previous.map(need => need.id === needId ? { ...need, handledBy: 'Maja Andersson' } : need));
      addResourceNeedActivity(needId, {
        type: 'status', author: 'Maja Andersson', initials: 'MA', time: 'Just nu',
        text: 'Beställaren tog tillbaka kontrollen', detail: 'Resursbehovet hanteras åter av beställaren.',
      });
    }
  }, [addOrderActivity, addResourceNeedActivity, careCanStaff, resourceNeeds, resourceOrders]);

  const handleOrderAllResourceNeeds = useCallback((needIds: string[]) => {
    if (!careCanManage && !careCanStaff) return;
    const selectedNeedIds = new Set(needIds);
    const openNeeds = resourceNeeds.filter(need => selectedNeedIds.has(need.id))
      .filter(need => need.status === 'Öppet' && !need.workflowStatus
        && (!careOrganisation || careAccessibleUnitIds.has(careItemUnitId(need) ?? '')));
    if (openNeeds.length === 0) return;
    const newOrders = openNeeds.map(need => ({
          id: `resource-order-${need.id}`,
          personId: need.personId,
          unitId: need.unitId,
          personName: need.personName,
          role: need.role,
          dateStr: need.dateStr,
          shift: need.shift,
          resourceType: 'vikarie' as const,
          status: 'Beställd' as const,
          orderedBy: careOrganisation ? selectedCarePersona.name : 'Maja Andersson',
          handledBy: careOrganisation ? 'Central bemanning' : 'Lena Sjöberg',
          invitedSubstitutes: [],
        }));
    setResourceOrders(previous => {
      const ordersById = new Map(previous.map(order => [order.id, order]));
      newOrders.forEach(order => ordersById.set(order.id, order));
      return Array.from(ordersById.values());
    });
    openNeeds.forEach(need => updateLinkedNeedWorkflowStatus(`resource-order-${need.id}`, 'Beställd', careOrganisation ? 'Central bemanning' : 'Lena Sjöberg'));
    openNeeds.forEach(need => addResourceNeedActivity(need.id, {
      type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
      text: 'Resurs beställd', detail: `${need.personName} · ${need.dateStr} · ${need.shift.start}–${need.shift.end}`,
    }));
    newOrders.forEach(order => addOrderActivity(order.id, {
      type: 'system', author: 'Du', initials: 'JV', time: 'Just nu',
      text: 'Beställningen skapades från ett resursbehov', detail: `${order.personName} · ${order.dateStr} · ${order.shift.start}–${order.shift.end}`,
    }));
  }, [addOrderActivity, addResourceNeedActivity, careAccessibleUnitIds, careCanManage, careCanStaff, careOrganisation, resourceNeeds, selectedCarePersona.name, updateLinkedNeedWorkflowStatus]);

  const openSeriesFromNeeds = useCallback((needIds: string[]) => {
    const selected = new Set(needIds);
    openPassSeries(seriesTargetsFromNeeds(resourceNeeds.filter(need => selected.has(need.id) && need.status === 'Öppet'
      && (!careOrganisation || careAccessibleUnitIds.has(careItemUnitId(need) ?? '')))));
  }, [careAccessibleUnitIds, careOrganisation, openPassSeries, resourceNeeds]);

  const commitPassSeries = useCallback((action: 'assign' | 'request', targetsOverride?: PassSeriesTarget[], candidateOverride?: SubstituteCandidate) => {
    const targets = targetsOverride ?? seriesTargets;
    if (!targets?.length || (action === 'assign' ? !careCanStaff : !careCanAssess && !careCanManage)) return;
    if (targets.some(target => target.unitId !== targets[0].unitId || target.role !== targets[0].role
      || !careAccessibleUnitIds.has(target.unitId)
      || fills.some(fill => fill.personId === target.personId && fill.dateStr === target.dateStr)
      || resourceNeeds.some(need => need.personId === target.personId && need.dateStr === target.dateStr && need.status === 'Tillsatt'))) return;
    const candidate = action === 'assign' ? findSeriesCandidates(targets).find(item => item.id === (candidateOverride?.id ?? seriesCandidateId)) : undefined;
    if (action === 'assign' && !candidate) return;
    const seriesId = targets.length > 1 ? targets[0].seriesId ?? `care-series-${crypto.randomUUID()}` : undefined;
    const needFor = (target: PassSeriesTarget): ResourceNeed => ({ ...(resourceNeeds.find(need => need.personId === target.personId && need.dateStr === target.dateStr && need.status !== 'Borttaget') ?? {
      id: target.needId ?? `resource-need-${target.personId}|${target.dateStr}`,
      personId: target.personId, personName: target.personName, role: target.role,
      dateStr: target.dateStr, shift: target.shift, source: target.source, reason: target.reason,
      status: 'Öppet', createdBy: selectedCarePersona.name, handledBy: 'Central bemanning',
    }), seriesId });
    const affected = targets.map(needFor);
    const affectedIds = new Set(affected.map(need => need.id));
    setResourceNeeds(previous => [
      ...previous.filter(need => !affectedIds.has(need.id)),
      ...affected.map(need => action === 'assign'
        ? { ...need, status: 'Tillsatt' as const, workflowStatus: 'Tillsatt' as const, assignedSubstituteId: candidate!.id, assignedSubstituteName: candidate!.name }
        : { ...need, status: 'Öppet' as const, workflowStatus: 'Beställd' as const, handledBy: 'Central bemanning' }),
    ]);
    if (action === 'assign') {
      setFills(previous => [...previous, ...affected.map(need => ({
        personId: need.personId, dateStr: need.dateStr, fillType: need.source === 'pass' ? 'extra' as const : 'substitute' as const,
        person: { name: candidate!.name, role: candidate!.role }, substituteId: candidate!.id, shift: need.shift,
      }))]);
      setResourceOrders(previous => previous.map(order => affectedIds.has(order.id.replace(/^resource-order-/, ''))
        ? { ...order, status: 'Tillsatt' as const, acceptedSubstituteId: candidate!.id, handledBy: 'Central bemanning' } : order));
    } else {
      setResourceOrders(previous => {
        const byId = new Map(previous.map(order => [order.id, order]));
        affected.forEach(need => byId.set(`resource-order-${need.id}`, {
          id: `resource-order-${need.id}`, personId: need.personId, unitId: need.unitId, personName: need.personName, role: need.role,
          dateStr: need.dateStr, shift: need.shift, resourceType: need.source === 'pass' ? 'extrapass' : 'vikarie',
          status: 'Beställd', orderedBy: selectedCarePersona.name, handledBy: 'Central bemanning', invitedSubstitutes: [],
        }));
        return Array.from(byId.values());
      });
    }
    affected.forEach(need => {
      addResourceNeedActivity(need.id, { type: action === 'assign' ? 'assignment' : 'status', author: selectedCarePersona.name,
        initials: 'DU', time: 'Just nu', text: action === 'assign' ? 'Passserie tillsatt' : 'Passserie skickad till central bemanning',
        detail: `${need.dateStr} · ${need.shift.start}–${need.shift.end}${candidate ? ` · ${candidate.name}` : ''}` });
      addPassActivity(`${need.personId}|${need.dateStr}`, { type: action === 'assign' ? 'assignment' : 'status', author: selectedCarePersona.name,
        initials: 'DU', time: 'Just nu', text: action === 'assign' ? 'Pass tillsatt i serie' : 'Pass skickat till bemanning',
        detail: candidate?.name ?? 'Central bemanning' });
    });
    setSeriesTargets(null);
    setSelectedScheduleCellKeys([]);
    setSelectedSchedulePersonIds([]);
    scheduleSelectionAnchorRef.current = null;
  }, [addPassActivity, addResourceNeedActivity, careAccessibleUnitIds, careCanAssess, careCanManage, careCanStaff, fills, findSeriesCandidates, resourceNeeds, selectedCarePersona.name, seriesCandidateId, seriesTargets]);

  const handleAssignAllResourceNeeds = useCallback((needIds: string[]) => {
    if (!careCanStaff) return;
    const selectedNeedIds = new Set(needIds);
    const openNeeds = resourceNeeds.filter(need => selectedNeedIds.has(need.id))
      .filter(need => need.status === 'Öppet' && !need.workflowStatus
        && (!careOrganisation || careAccessibleUnitIds.has(careItemUnitId(need) ?? '')));
    if (openNeeds.length === 0) return;
    const usedSubstitutes = new Set<string>();
    const assignments = (careOrganisation ? openNeeds.flatMap(need => {
      const substitute = getAvailableSubs(need.shift, parseDate(need.dateStr), 1, effectiveAvailabilityOverrides, substituteAbsences, panelCandidates)
        .find(candidate => candidate.role === need.role && !usedSubstitutes.has(`${candidate.id}|${need.dateStr}`));
      if (!substitute) return [];
      usedSubstitutes.add(`${substitute.id}|${need.dateStr}`);
      return [{ need, substitute }];
    }) : openNeeds.map((need, index) => ({
      need,
      substitute: SUBSTITUTE_CANDIDATES[index % SUBSTITUTE_CANDIDATES.length],
    }))) as Array<{ need: ResourceNeed; substitute: SubstituteCandidate }>;
    setFills(previous => [
      ...previous.filter(fill => !assignments.some(({ need }) => fill.personId === need.personId && fill.dateStr === need.dateStr)),
      ...assignments.map(({ need, substitute }) => ({
        personId: need.personId,
        dateStr: need.dateStr,
        fillType: 'substitute' as const,
        person: { name: substitute.name, role: substitute.role },
      })),
    ]);
    setResourceNeeds(previous => previous.map(need => {
      const assignment = assignments.find(item => item.need.id === need.id);
      return assignment ? { ...need, status: 'Tillsatt' as const, workflowStatus: 'Tillsatt', assignedSubstituteId: assignment.substitute.id, assignedSubstituteName: assignment.substitute.name } : need;
    }));
    assignments.forEach(({ need, substitute }) => addResourceNeedActivity(need.id, {
      type: 'assignment', author: 'Systemet', initials: 'AI', time: 'Just nu',
      text: 'Resursbehov tillsattes automatiskt', detail: `${substitute.name} · ${substitute.role}`,
    }));
  }, [addResourceNeedActivity, careAccessibleUnitIds, careCanStaff, careOrganisation, effectiveAvailabilityOverrides, panelCandidates, resourceNeeds, substituteAbsences]);

  const handleDirectAssignment = useCallback((personId: string, dateStr: string, shift: Shift, fillType: 'substitute' | 'extra', preferredCandidate?: SubstituteCandidate, remainingPassId?: string) => {
    if (careOrganisation && noReplacementKeys.has(`${personId}|${dateStr}`)) return;
    const linkedNeed = resourceNeeds.find(need => need.personId === personId && need.dateStr === dateStr && need.status !== 'Borttaget');
    if (careOrganisation && fillType === 'substitute') shift = linkedNeed?.shift ?? getAbsenceStaffingShift(personId, dateStr, shift);
    if (!resourceNeedPrototype || !careCanStaff || (careOrganisation && !careAccessibleUnitIds.has(linkedNeed ? careItemUnitId(linkedNeed) ?? '' : CARE_STAFF_POSITION.get(personId)?.unitId ?? ''))) return;
    const employee = employees.find(item => item.id === personId);
    const remainingPass = remainingPassId ? remainingPasses.find(pass => pass.id === remainingPassId) : undefined;
    if (!employee && !remainingPass && !linkedNeed) return;
    const date = parseDate(dateStr);
    const candidates = getAvailableSubs(shift, date, 1, effectiveAvailabilityOverrides, substituteAbsences, panelCandidates)
      .filter(candidate => !careOrganisation || candidate.role === (employee?.role ?? linkedNeed?.role))
      .sort((a, b) => candidateRankScore(b, date, shift, effectiveAvailabilityOverrides, substituteAbsences)
        - candidateRankScore(a, date, shift, effectiveAvailabilityOverrides, substituteAbsences));
    const invited = preferredCandidate && (!careOrganisation || preferredCandidate.role === (employee?.role ?? linkedNeed?.role))
      ? [preferredCandidate] : candidates.slice(0, isActivityTimelineScenario ? 1 : 3);
    const key = `${personId}|${dateStr}`;
    const targetName = employee?.name ?? (linkedNeed ? careWorkplace(personId, linkedNeed.unitId) : 'Pass kvar');

    addPassActivity(key, {
      type: 'system', author: 'Systemet', initials: 'AI', time: 'Just nu',
      text: 'Tillsätt direkt startades',
      detail: invited.length ? `Automatiken rangordnade ${invited.length} lämpliga vikarier.` : 'Inga tillgängliga vikarier hittades.',
    });
    if (employee) addPersonActivity(personId, {
      type: 'system', author: 'Systemet', initials: 'AI', time: 'Just nu',
      text: 'Automatisk tillsättning startades',
      detail: `${dateStr} · ${shift.start}–${shift.end}`,
    });

    if (!invited.length) {
      const failureReason = 'Ingen lämplig vikarie var tillgänglig.';
      setAssignmentFailures(previous => ({ ...previous, [key]: failureReason }));
      addPassActivity(key, { type: 'status', author: 'Systemet', initials: 'AI', time: 'Just nu', text: 'Ingen vikarie kunde förfrågas', detail: 'Passet är fortfarande otillsatt.' });
      if (employee) addPersonActivity(personId, { type: 'status', author: 'Systemet', initials: 'AI', time: 'Just nu', text: 'Tillsättning kunde inte genomföras', detail: failureReason });
      return;
    }

    const substitute = invited[0];
    addPassActivity(key, {
      type: 'status', author: 'Systemet', initials: 'AI', time: 'Just nu',
      text: 'Förfrågan skickad till vikarie',
      detail: substitute.name,
    });
    if (employee) addPersonActivity(personId, {
      type: 'status', author: 'Systemet', initials: 'AI', time: 'Just nu',
      text: 'Förfrågan skickad till vikarie',
      detail: substitute.name,
    });
    addSubstituteActivity(substitute.id, {
      type: 'status', author: 'Systemet', initials: 'AI', time: 'Just nu',
      text: `Förfrågan om ${fillType === 'extra' ? 'extrapass' : 'vikariepass'}`,
      detail: `${dateStr} · ${shift.start}–${shift.end} · Tillgänglig`,
    });

    setAssignmentFailures(previous => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
    if (remainingPassId) {
      setRemainingPasses(previous => previous.map(pass => pass.id === remainingPassId
        ? { ...pass, assignedSubstituteId: substitute.id, assignedSubstituteName: substitute.name }
        : pass));
    } else {
      setFills(previous => [
        ...previous.filter(fill => !(fill.personId === personId && fill.dateStr === dateStr)),
        { personId, dateStr, fillType, person: { name: substitute.name, role: substitute.role }, substituteId: substitute.id, shift },
      ]);
      const assignedNeed = resourceNeeds.find(need => need.personId === personId && need.dateStr === dateStr && need.status === 'Öppet');
      setResourceNeeds(previous => previous.map(need =>
        need.personId === personId && need.dateStr === dateStr && need.status === 'Öppet'
          ? { ...need, status: 'Tillsatt' as const, workflowStatus: 'Tillsatt', assignedSubstituteId: substitute.id, assignedSubstituteName: substitute.name }
          : need,
      ));
      if (assignedNeed) addResourceNeedActivity(assignedNeed.id, {
        type: 'assignment', author: 'Systemet', initials: 'AI', time: 'Just nu',
        text: 'Resursbehov tillsattes automatiskt', detail: `${substitute.name} · ${substitute.role}`,
      });
    }
    addPassActivity(key, {
      type: 'assignment', author: 'Systemet', initials: 'AI', time: 'Just nu',
      text: 'Passet tillsattes automatiskt', detail: `${substitute.name} · ${substitute.role}`,
    });
    if (employee) addPersonActivity(personId, {
      type: 'assignment', author: 'Systemet', initials: 'AI', time: 'Just nu',
      text: 'Passet tillsattes automatiskt', detail: `${dateStr} · ${shift.start}–${shift.end} · ${substitute.name}`,
    });
    addSubstituteActivity(substitute.id, {
      type: 'assignment', author: 'Systemet', initials: 'AI', time: 'Just nu',
      text: 'Tackade ja och tillsattes', detail: `${targetName} · ${dateStr} · ${shift.start}–${shift.end}`,
    });
  }, [addPassActivity, addPersonActivity, addResourceNeedActivity, addSubstituteActivity, careAccessibleUnitIds, careCanStaff, careOrganisation, effectiveAvailabilityOverrides, employees, isActivityTimelineScenario, noReplacementKeys, panelCandidates, remainingPasses, resourceNeedPrototype, resourceNeeds, setResourceNeeds, substituteAbsences]);

  useEffect(() => {
    if (!resourceNeedPrototype || !automation?.isAutomationActive || !careCanStaff) {
      automationProcessedNeedIdsRef.current.clear();
      return;
    }
    if (confirmState) return;
    const openNeed = resourceNeeds.find(need => need.status === 'Öppet' && !automationProcessedNeedIdsRef.current.has(need.id));
    const openRemainingPass = isActivityTimelineScenario
      ? remainingPasses.find(pass => !pass.assignedSubstituteId && !automationProcessedNeedIdsRef.current.has(pass.id))
      : undefined;
    if (!openNeed && !openRemainingPass) return;
    if (careOrganisation && openNeed) {
      const group = nearbySeriesNeeds(openNeed, resourceNeeds);
      if (group.length > 1) {
        group.forEach(need => automationProcessedNeedIdsRef.current.add(need.id));
        const targets = seriesTargetsFromNeeds(group);
        const available = findSeriesCandidates(targets);
        const candidate = automation.automationMode === 'free-then-confirm'
          ? (automation.autoAssignFreeSubstitutes ? available.find(item => item.costLevel === 'Gratis') : undefined)
          : available[0];
        if (candidate) commitPassSeries('assign', targets, candidate);
        else if (available.length > 0 && automation.automationMode === 'free-then-confirm' && automation.askBeforePaidSubstitutes) {
          openPassSeries(targets);
          setSeriesCandidateId(available[0].id);
        }
        return;
      }
    }
    const target = openNeed ?? openRemainingPass!;
    const isRemainingPass = !openNeed;
    const personId = isRemainingPass ? target.id : (target as ResourceNeed).personId;
    const targetDate = target.dateStr;
    const targetShift = target.shift;
    const targetFillType = isRemainingPass || (target as ResourceNeed).source !== 'pass' ? 'substitute' : 'extra';
    automationProcessedNeedIdsRef.current.add(target.id);

    if (automation.automationMode !== 'free-then-confirm') {
      handleDirectAssignment(personId, targetDate, targetShift, targetFillType, undefined, isRemainingPass ? target.id : undefined);
      return;
    }
    const date = parseDate(targetDate);
    const available = getAvailableSubs(targetShift, date, 1, effectiveAvailabilityOverrides, substituteAbsences, panelCandidates)
      .sort((a, b) => candidateRankScore(b, date, targetShift, effectiveAvailabilityOverrides, substituteAbsences)
        - candidateRankScore(a, date, targetShift, effectiveAvailabilityOverrides, substituteAbsences));
    const freeCandidate = automation.autoAssignFreeSubstitutes ? available.find(candidate => candidate.costLevel === 'Gratis') : undefined;
    if (freeCandidate) {
      handleDirectAssignment(personId, targetDate, targetShift, targetFillType, freeCandidate, isRemainingPass ? target.id : undefined);
      return;
    }
    const paidCandidate = available[0];
    if (!paidCandidate || !automation.askBeforePaidSubstitutes) {
      if (paidCandidate && !automation.askBeforePaidSubstitutes) {
        handleDirectAssignment(personId, targetDate, targetShift, targetFillType, paidCandidate, isRemainingPass ? target.id : undefined);
        return;
      }
      handleDirectAssignment(personId, targetDate, targetShift, targetFillType, undefined, isRemainingPass ? target.id : undefined);
      return;
    }
    if (!isRemainingPass) setResourceNeedAssignmentId((target as ResourceNeed).id);
    const targetEmployee = isRemainingPass ? undefined : employees.find(employee => employee.id === personId);
    setConfirmState({
      substitutes: [paidCandidate],
      targetPersonId: personId,
      targetDateStr: targetDate,
      targetShift,
      fillType: targetFillType,
      unit: isRemainingPass ? (target as RemainingPass).unit : careOrganisation ? careWorkplace(personId, (target as ResourceNeed).unitId) : targetEmployee?.department ?? (target as ResourceNeed).role,
      targetRemainingPassId: isRemainingPass ? target.id : undefined,
      unitLocked: isRemainingPass || isSchoolScenario(selectedOrganisation),
      costApproval: true,
    });
  }, [automation, careCanStaff, careOrganisation, commitPassSeries, confirmState, effectiveAvailabilityOverrides, employees, findSeriesCandidates, handleDirectAssignment, isActivityTimelineScenario, openPassSeries, panelCandidates, remainingPasses, resourceNeedPrototype, resourceNeeds, selectedOrganisation, substituteAbsences]);

  const handleResourceNeedAction = useCallback((needId: string, action: ResourceNeedAction) => {
    const need = resourceNeeds.find(item => item.id === needId);
    if (!need) return;
    const seriesMembers = need.seriesId ? resourceNeeds.filter(item => item.seriesId === need.seriesId && item.status !== 'Borttaget') : [need];
    const seriesIds = seriesMembers.map(item => item.id);
    if (careOrganisation && !careAccessibleUnitIds.has(careItemUnitId(need) ?? '')) return;
    if (careOrganisation && action.id !== 'open' && action.id !== 'comment') {
      if (['remove', 'split-series'].includes(action.id) && !careCanAssess && !careCanManage) return;
      if (action.id === 'order' && !careCanManage && !careCanStaff) return;
      if (['assign', 'find-substitute', 'assign-direct'].includes(action.id) && !careCanStaff) return;
    }
    if (action.id === 'open') {
      setResourceNeedDetail(need);
      return;
    }
    if (action.id === 'split-series' && need.seriesId) {
      setResourceNeeds(current => current.map(item => item.seriesId === need.seriesId ? { ...item, seriesId: undefined } : item));
      seriesIds.forEach(id => addResourceNeedActivity(id, { type: 'status', author: selectedCarePersona.name,
        initials: initialsFromName(selectedCarePersona.name), time: 'Just nu', text: 'Resursbehovsserien delades upp' }));
      return;
    }
    if (action.id === 'comment') {
      openNeedComment(seriesIds);
      return;
    }
    if (seriesMembers.length > 1) {
      if (action.id === 'remove') {
        setResourceNeeds(current => current.map(item => seriesIds.includes(item.id) ? { ...item, status: 'Borttaget' as const } : item));
        setVacancyKeys(current => current.filter(key => !seriesMembers.some(item => key === `${item.personId}|${item.dateStr}`)));
        seriesIds.forEach(id => addResourceNeedActivity(id, { type: 'status', author: selectedCarePersona.name,
          initials: initialsFromName(selectedCarePersona.name), time: 'Just nu', text: 'Resursbehovet togs bort ur serien' }));
        setResourceNeedDetail(null);
        return;
      }
      if (action.id === 'order') { handleCreateResourceOrderForNeed(need); return; }
      if (action.id === 'assign-direct') { handleAssignAllResourceNeeds(seriesIds); return; }
      if (action.id === 'assign' || action.id === 'find-substitute') { openSeriesFromNeeds(seriesIds); return; }
    }
    if (action.id === 'remove') {
      setResourceNeeds(previous => previous.map(item => item.id === needId ? { ...item, status: 'Borttaget' as const } : item));
      setVacancyKeys(previous => previous.filter(key => key !== `${need.personId}|${need.dateStr}`));
      addResourceNeedActivity(needId, {
        type: 'status', author: 'Du', initials: 'JV', time: 'Just nu',
        text: 'Resursbehovet togs bort', detail: `${need.personName} · ${need.dateStr}`,
      });
      if (resourceNeedDetail?.id === needId) setResourceNeedDetail(null);
      return;
    }
    if (action.id === 'assign') {
      handleOpenResourceNeedAssignment(need);
      return;
    }
    if (action.id === 'find-substitute') {
      handleOpenResourceNeedAssignment(need, true);
      return;
    }
    if (action.id === 'assign-direct') {
      handleDirectAssignment(need.personId, need.dateStr, need.shift, need.source === 'pass' ? 'extra' : 'substitute');
      return;
    }
    if (action.id === 'order') handleCreateResourceOrderForNeed(need);
  }, [addResourceNeedActivity, careAccessibleUnitIds, careCanAssess, careCanManage, careCanStaff, careOrganisation, handleAssignAllResourceNeeds, handleCreateResourceOrderForNeed, handleDirectAssignment, handleOpenResourceNeedAssignment, openNeedComment, openSeriesFromNeeds, resourceNeedDetail, resourceNeeds, selectedCarePersona.name]);

  useEffect(() => {
    if (!pendingNewCareAction || !resourceNeeds.some(need => need.id === pendingNewCareAction.needId)) return;
    if (handledNewCareActionRef.current === pendingNewCareAction.needId) return;
    handledNewCareActionRef.current = pendingNewCareAction.needId;
    handleResourceNeedAction(pendingNewCareAction.needId, pendingNewCareAction.action);
    setPendingNewCareAction(null);
  }, [handleResourceNeedAction, pendingNewCareAction, resourceNeeds]);

  const handleCreateAbsence = useCallback(() => {
    if (!absenceDialogState || !careCanAssess) return;
    const { personId, personName, startDate, endDate, startTime, endTime, reason } = absenceDialogState;
    if (endDate < startDate) return;
    if (startDate === endDate && !isValidAbsenceInterval(absenceDialogState.shift, { start: startTime, end: endTime })) return;

    const start = parseDate(startDate);
    const end = parseDate(endDate);
    const seriesId = startDate !== endDate ? `care-series-${crypto.randomUUID()}` : undefined;
    for (let date = new Date(start); date <= end; date = addDays(date, 1)) {
      const dateStr = toDateStr(date);
      const key = `${personId}|${dateStr}`;
      RUNTIME_ABSENCE_DAYS[key] = reason;
      const shift = getScheduleShift(personId, date, 'alla');
      if (shift) {
        const interval = startDate === endDate ? { start: startTime, end: endTime } : { start: shift.start, end: shift.end };
        RUNTIME_ABSENCE_SHIFTS[key] = shift;
        RUNTIME_ABSENCE_REASONS[key] = reason;
        if (interval.start === shift.start && interval.end === shift.end) delete RUNTIME_ABSENCE_INTERVALS[key];
        else RUNTIME_ABSENCE_INTERVALS[key] = interval;
        delete RUNTIME_SHIFT_OVERRIDES[key];
        setFills(previous => previous.filter(fill => !(fill.personId === personId && fill.dateStr === dateStr)));
        setVacancyKeys(previous => previous.filter(vacancyKey => vacancyKey !== key));
        const activity = {
          type: 'status' as const,
          author: 'Du',
          initials: 'JV',
          time: 'Just nu',
          text: `${reason} registrerades`,
          detail: `${personName} · ${dateStr} · ${interval.start}–${interval.end}`,
        };
        addPassActivity(key, activity);
        addPersonActivity(personId, activity);
        if (resourceNeedPrototype && (reason === 'Sjuk' || automation?.isAutomationActive)) {
          createResourceNeed(personId, dateStr, { ...shift, ...interval }, reason, 'frånvaro', true, seriesId);
        }
      }
    }
    setAbsenceDialogState(null);
    setAbsenceVersion(version => version + 1);
  }, [absenceDialogState, addPassActivity, addPersonActivity, automation?.isAutomationActive, careCanAssess, createResourceNeed, getScheduleShift, resourceNeedPrototype]);

  const createSelectedScheduleVacancies = useCallback((keys: string[]) => {
    if (!keys.length || !careCanAssess) return;
    const targets = Array.from(new Set(keys)).map(key => {
      const divider = key.lastIndexOf('|');
      const personId = key.slice(0, divider);
      const dateStr = key.slice(divider + 1);
      return { key, personId, dateStr, shift: getScheduleShift(personId, parseDate(dateStr), selectedPass) };
    });
    if (targets.some(target => !target.shift || target.dateStr < TODAY_STR
      || noReplacementKeys.has(target.key)
      || !careAccessibleUnitIds.has(CARE_STAFF_POSITION.get(target.personId)?.unitId ?? '')
      || resourceNeeds.some(need => need.personId === target.personId && need.dateStr === target.dateStr && need.status !== 'Borttaget')
      || resourceOrders.some(order => order.personId === target.personId && order.dateStr === target.dateStr && order.status !== 'Avbruten')
      || fills.some(fill => fill.personId === target.personId && fill.dateStr === target.dateStr))) return;
    const first = targets[0];
    const sameUnitAndRole = targets.length > 1 && targets.every(target =>
      CARE_STAFF_POSITION.get(target.personId)?.unitId === CARE_STAFF_POSITION.get(first.personId)?.unitId
      && employees.find(employee => employee.id === target.personId)?.role === employees.find(employee => employee.id === first.personId)?.role);
    const seriesId = sameUnitAndRole ? `care-series-${crypto.randomUUID()}` : undefined;
    targets.forEach(target => createResourceNeed(target.personId, target.dateStr, target.shift!,
      RUNTIME_ABSENCE_REASONS[target.key], RUNTIME_ABSENCE_SHIFTS[target.key] ? 'frånvaro' : 'vakans', true, seriesId));
  }, [careAccessibleUnitIds, careCanAssess, createResourceNeed, employees, fills, getScheduleShift, noReplacementKeys, resourceNeeds, resourceOrders, selectedPass]);

  const handleContextAction = useCallback((event: { itemData?: ContextAction }) => {
    const target = ctxRef.current;
    const selectedAction = event.itemData;
    const action = selectedAction?.id;
    if (!target || !selectedAction || selectedAction.disabled || !action) return;
    const groupKeys = selectedPassContextKeysRef.current;
    selectedPassContextKeysRef.current = null;
    if (action === 'comment-selection') {
      if (target.fromPersonDetail) setPersonDetailId(null);
      setScheduleSelectionComment({ cellKeys: groupKeys ?? [`${target.personId}|${target.dateStr}`], personIds: [] });
      setScheduleSelectionCommentText('');
      return;
    }
    if (groupKeys && groupKeys.length > 1) {
      const cells = groupKeys.map(key => {
        const divider = key.lastIndexOf('|');
        const personId = key.slice(0, divider);
        const dateStr = key.slice(divider + 1);
        return { key, personId, dateStr,
          need: resourceNeeds.find(need => need.personId === personId && need.dateStr === dateStr && need.status !== 'Borttaget'),
          order: resourceOrders.find(order => order.personId === personId && order.dateStr === dateStr && order.status !== 'Avbruten'),
        };
      });
      if (cells.some(cell => !careAccessibleUnitIds.has(CARE_STAFF_POSITION.get(cell.personId)?.unitId ?? ''))) return;
      if (target.fromPersonDetail) setPersonDetailId(null);
      if (action === 'select-absence-series') {
        const keys = Array.from(new Set(cells.flatMap(cell => absenceSeriesKeys(cell.personId, cell.dateStr))));
        if (keys.length <= cells.length) return;
        setSelectedScheduleCellKeys(keys);
        setSelectedSchedulePersonIds([]);
        scheduleSelectionAnchorRef.current = { kind: 'cell', personId: target.personId, dateStr: target.dateStr };
        return;
      }
      if (action === 'mark-no-replacement' || action === 'clear-no-replacement') {
        cells.forEach(cell => toggleNoReplacement(cell.personId, cell.dateStr));
        return;
      }
      if (action === 'make-vacancy' || action === 'primary') {
        createSelectedScheduleVacancies(groupKeys);
        return;
      }
      if (action === 'order-resource' || action === 'assign-direct') {
        const needs = cells.flatMap(cell => cell.need?.status === 'Öppet' && !cell.need.workflowStatus && !cell.order ? [cell.need.id] : []);
        if (needs.length !== cells.length) return;
        if (action === 'order-resource') handleOrderAllResourceNeeds(needs);
        else handleAssignAllResourceNeeds(needs);
        return;
      }
      if (action === 'find-substitute') {
        const series = cells.map(cell => scheduleSeriesTarget(cell.personId, cell.dateStr));
        if (series.every((item): item is PassSeriesTarget => Boolean(item))
          && series.every(item => item.unitId === series[0].unitId && item.role === series[0].role)) openPassSeries(series);
        return;
      }
      return;
    }
    if (careOrganisation) {
      if (!careAccessibleUnitIds.has(CARE_STAFF_POSITION.get(target.personId)?.unitId ?? '')) return;
      if (action !== 'show-details'
        && action !== 'select-absence-series'
        && !(careCanAssess && ['primary', 'make-vacancy', 'create-absence', 'mark-no-replacement', 'clear-no-replacement'].includes(action))
        && !((careCanManage || careCanStaff) && action === 'order-resource')
        && !(careCanStaff && ['find-substitute', 'find-activity-substitute', 'assign-direct'].includes(action))) return;
    }
    if (action === 'mark-no-replacement' || action === 'clear-no-replacement') {
      toggleNoReplacement(target.personId, target.dateStr);
      return;
    }
    if (action === 'select-absence-series') {
      const keys = absenceSeriesKeys(target.personId, target.dateStr);
      if (keys.length < 2) return;
      setSelectedScheduleCellKeys(keys);
      setSelectedSchedulePersonIds([]);
      scheduleSelectionAnchorRef.current = { kind: 'cell', personId: target.personId, dateStr: target.dateStr };
      if (target.fromPersonDetail) setPersonDetailId(null);
      if (target.fromPassDetail) setDetailState(null);
      setScheduleSelectionMenu({ x: Math.max(8, window.innerWidth / 2 - 140), y: Math.max(8, window.innerHeight / 2 - 140), cellKeys: keys, personIds: [] });
      return;
    }
    if (target.fromPersonDetail) setPersonDetailId(null);
    if (target.fromPassDetail) setDetailState(null);
    const remainingPass = remainingPasses.find(pass => pass.id === target.personId && pass.dateStr === target.dateStr);
    if (action === 'find-activity-substitute' && selectedAction.activity) {
      const activity = selectedAction.activity;
      const activityPersonId = activity.employeeId || target.personId;
      const activityDateStr = activity.dateStr || target.dateStr;
      const activityRemainingPass = remainingPasses.find(pass => pass.id === activityPersonId && pass.dateStr === activityDateStr) ?? remainingPass;
      const employee = employees.find(item => item.id === activityPersonId);
      handleOpenScheduleActivityPanel(
        activityPersonId,
        activityDateStr,
        activity,
        activityRemainingPass ? 'Resursbehov' : employee?.name ?? 'Medarbetare',
        activityRemainingPass?.unit ?? employee?.department ?? employee?.role ?? 'Vård',
      );
      return;
    }
    if (remainingPass) {
      if (action === 'primary' || action === 'find-substitute') {
        handleOpenRemainingPassPanel(remainingPass, action === 'find-substitute');
      } else if (action === 'assign-direct') {
        handleDirectAssignment(remainingPass.id, remainingPass.dateStr, remainingPass.shift, 'substitute', undefined, remainingPass.id);
      } else if (action === 'order-resource') {
        handleOpenResourceOrderDialog(target);
      } else if (action === 'show-details') {
        handleOpenDetail(remainingPass.id, 'Pass kvar', remainingPass.unit, remainingPass.dateStr, remainingPass.shift, 'vacant');
      }
      return;
    }

    if (action === 'make-vacancy') {
      const key = `${target.personId}|${target.dateStr}`;
      const targetShift = getScheduleShift(target.personId, parseDate(target.dateStr), 'alla');
      if (resourceNeedPrototype && targetShift) {
        if (!careOrganisation && RUNTIME_ABSENCE_SHIFTS[key] && RUNTIME_ABSENCE_REASONS[key] !== 'Sjuk') return;
        createResourceNeed(target.personId, target.dateStr, targetShift, RUNTIME_ABSENCE_REASONS[key], careOrganisation ? 'vakans' : RUNTIME_ABSENCE_SHIFTS[key] ? 'frånvaro' : 'vakans', true);
        return;
      }
      setVacancyKeys(previous => previous.includes(key) ? previous : [...previous, key]);
      const employee = employees.find(emp => emp.id === target.personId);
      const shift = getScheduleShift(target.personId, parseDate(target.dateStr), 'alla');
      addPassActivity(key, {
        type: 'status', author: 'Du', initials: 'JV', time: 'Just nu', text: 'Resursbehov skapades för passet',
        detail: `${employee?.name ?? 'Medarbetare'} · ${target.dateStr}${shift ? ` · ${shift.start}–${shift.end}` : ''}`,
      });
      return;
    }

    if (action === 'find-substitute') {
      handleOpenVacancyPanel(target.personId, target.dateStr, true);
      return;
    }
    if (action === 'assign-direct') {
      const shift = getScheduleShift(target.personId, parseDate(target.dateStr), 'alla');
      if (shift) handleDirectAssignment(target.personId, target.dateStr, shift, target.type === 'normal' ? 'extra' : 'substitute');
      return;
    }
    if (action === 'primary') {
      if (resourceNeedPrototype) {
        const shift = getScheduleShift(target.personId, parseDate(target.dateStr), 'alla');
        if (shift) createResourceNeed(target.personId, target.dateStr, shift, undefined, careOrganisation ? 'vakans' : 'pass');
        return;
      }
      if (target.type === 'vacant') handleOpenVacancyPanel(target.personId, target.dateStr);
      else handleOpenExtraPanel(target.personId, target.dateStr);
      return;
    }
    if (action === 'order-resource') {
      handleOpenResourceOrderDialog(target);
      return;
    }

    if (action === 'create-absence') {
      openSicknessDialog(target.personId, target.dateStr);
      return;
    }

    const employee = employees.find(emp => emp.id === target.personId);
    const shift = getScheduleShift(target.personId, parseDate(target.dateStr), 'alla');
    if (employee && shift) {
      handleOpenDetail(
        employee.id,
        employee.name,
        employee.role,
        target.dateStr,
        shift,
        getColorScheme(target.personId, target.dateStr, fills, vacancyKeys),
      );
    }
  }, [addPassActivity, careAccessibleUnitIds, careCanAssess, careCanManage, careCanStaff, careOrganisation, createResourceNeed, createSelectedScheduleVacancies, employees, fills, getScheduleShift, handleAssignAllResourceNeeds, handleDirectAssignment, handleOpenDetail, handleOpenExtraPanel, handleOpenScheduleActivityPanel, handleOpenVacancyPanel, handleOpenResourceOrderDialog, handleOrderAllResourceNeeds, navigateTo, openPassSeries, openSicknessDialog, remainingPasses, resourceNeedPrototype, resourceNeeds, resourceOrders, selectedOrganisation, toggleNoReplacement, vacancyKeys]);

  const handlePassDetailContextAction = useCallback((action: ContextAction) => {
    if (!detailState) return;
    ctxRef.current = {
      personId: detailState.empId,
      dateStr: detailState.dateStr,
      type: detailState.color === 'absence' ? 'absence' : detailState.color === 'vacant' || passDetailRemainingPass ? 'vacant' : 'normal',
    };
    handleContextAction({ itemData: action });
    if (action.id !== 'mark-no-replacement' && action.id !== 'clear-no-replacement') setDetailState(null);
  }, [detailState, handleContextAction, passDetailRemainingPass]);

  const handlePersonContextAction = useCallback((event: { itemData?: { id?: string } }) => {
    if (!personContextId) return;
    const action = event.itemData?.id;
    if (action === 'show-person') {
      setPersonDetailId(personContextId);
      return;
    }
    if (action === 'report-sick') {
      const firstShiftDate = getPeriodDates(viewStart, period, columns)
        .find(date => Boolean(getScheduleShift(personContextId, date, 'alla')));
      if (firstShiftDate) openSicknessDialog(personContextId, toDateStr(firstShiftDate));
    }
  }, [columns, getScheduleShift, openSicknessDialog, period, personContextId, viewStart]);

  const selectionMenuCells = (scheduleSelectionMenu?.cellKeys ?? []).map(key => {
    const divider = key.lastIndexOf('|');
    const personId = key.slice(0, divider);
    const dateStr = key.slice(divider + 1);
    return {
      key, personId, dateStr,
      shift: getScheduleShift(personId, parseDate(dateStr), selectedPass),
      unitId: CARE_STAFF_POSITION.get(personId)?.unitId,
      need: resourceNeeds.find(need => need.personId === personId && need.dateStr === dateStr && need.status !== 'Borttaget'),
      order: resourceOrders.find(order => order.personId === personId && order.dateStr === dateStr && order.status !== 'Avbruten'),
    };
  });
  const selectionMenuCount = selectionMenuCells.length + (scheduleSelectionMenu?.personIds.length ?? 0);
  const selectionMenuPassCells = viewType === 'day-columns' && selectionMenuCells.length > 0
    && selectionMenuCells.every(cell => Boolean(cell.shift) && careAccessibleUnitIds.has(cell.unitId ?? ''));
  const selectionMenuCanComment = selectionMenuCount > 1 && (selectionMenuCells.length === 0 || selectionMenuPassCells);
  const selectionMenuOnlyCells = selectionMenuCells.length > 0 && !scheduleSelectionMenu?.personIds.length;
  const selectionMenuCanCreateVacancies = selectionMenuOnlyCells && careCanAssess && selectionMenuPassCells
    && selectionMenuCells.every(cell => cell.dateStr >= TODAY_STR && !cell.need && !cell.order
      && !noReplacementKeys.has(cell.key)
      && !fills.some(fill => fill.personId === cell.personId && fill.dateStr === cell.dateStr));
  const selectionMenuOpenNeeds = selectionMenuCells.flatMap(cell =>
    cell.need?.status === 'Öppet' && !cell.need.workflowStatus && !cell.order ? [cell.need] : []);
  const selectionMenuCanOrder = selectionMenuOnlyCells && selectionMenuPassCells && (careCanManage || careCanStaff)
    && selectionMenuCells.every(cell => cell.dateStr >= TODAY_STR)
    && selectionMenuOpenNeeds.length === selectionMenuCells.length;
  const selectionMenuSeriesTargets = selectionMenuOnlyCells && selectionMenuPassCells
    ? selectionMenuCells.flatMap(cell => scheduleSeriesTarget(cell.personId, cell.dateStr) ?? []) : [];
  const selectionMenuCanHandleSeries = selectionMenuOnlyCells && (careCanStaff || careCanAssess || careCanManage)
    && selectionMenuSeriesTargets.length === selectionMenuCells.length
    && selectionMenuSeriesTargets.every(target => target.unitId === selectionMenuSeriesTargets[0].unitId
      && target.role === selectionMenuSeriesTargets[0].role);
  const handleSelectionMenuAction = (action: 'comment' | 'create-vacancies' | 'series' | 'order' | 'clear') => {
    const menu = scheduleSelectionMenu;
    if (!menu) return;
    setScheduleSelectionMenu(null);
    if (action === 'clear') { clearScheduleSelection(); return; }
    if (menu.fromPersonDetail) setPersonDetailId(null);
    if (action === 'comment' && selectionMenuCanComment) {
      setScheduleSelectionComment({ cellKeys: menu.cellKeys, personIds: menu.personIds });
      setScheduleSelectionCommentText('');
    } else if (action === 'create-vacancies' && selectionMenuCanCreateVacancies) {
      createSelectedScheduleVacancies(menu.cellKeys);
    } else if (action === 'series' && selectionMenuCanHandleSeries) {
      openPassSeries(selectionMenuSeriesTargets);
    } else if (action === 'order' && selectionMenuCanOrder) {
      handleOrderAllResourceNeeds(selectionMenuOpenNeeds.map(need => need.id));
    }
  };
  const submitScheduleSelectionComment = () => {
    const targets = scheduleSelectionComment;
    const text = scheduleSelectionCommentText.trim();
    if (!targets || !text) return;
    const activity = {
      type: 'message' as const, author: selectedCarePersona.name, initials: initialsFromName(selectedCarePersona.name),
      time: 'Just nu', text, isCurrentUser: true,
    };
    targets.cellKeys.forEach(key => {
      const divider = key.lastIndexOf('|');
      const personId = key.slice(0, divider);
      const dateStr = key.slice(divider + 1);
      if (!getScheduleShift(personId, parseDate(dateStr), selectedPass)) return;
      const order = resourceOrders.find(item => item.personId === personId && item.dateStr === dateStr && item.status !== 'Avbruten');
      const need = resourceNeeds.find(item => item.personId === personId && item.dateStr === dateStr && item.status !== 'Borttaget');
      if (order) addOrderActivity(order.id, activity);
      else if (need) addResourceNeedActivity(need.id, activity);
      else addPassActivity(key, activity);
    });
    targets.personIds.forEach(personId => addPersonActivity(personId, activity));
    setScheduleSelectionComment(null);
    setScheduleSelectionCommentText('');
  };
  // ── Handlers: drag / drop ──
  const handleDragStartSub = useCallback((e: React.DragEvent, subId: string) => {
    const selectedIds = subScrollRef.current
      ? Array.from(subScrollRef.current.querySelectorAll('.schema-sub-checkbox:checked'))
        .map(input => (input as HTMLInputElement).dataset.subId)
        .filter((id): id is string => Boolean(id))
      : [];
    const ids = selectedIds.includes(subId) ? selectedIds : [subId];
    e.dataTransfer.setData('substituteIds', JSON.stringify(ids));
    e.dataTransfer.setData('substituteId', subId);
    e.dataTransfer.effectAllowed = 'copy';
  }, []);

  const handleDragStartAvailability = useCallback((event: React.DragEvent, candidateId: string, dateStr: string) => {
    event.stopPropagation();
    const payload = JSON.stringify({ candidateId, dateStr });
    event.dataTransfer.setData('candidateAvailability', payload);
    event.dataTransfer.setData('text/plain', payload);
    event.dataTransfer.effectAllowed = 'copy';
  }, []);

  const handleCellDragOver = useCallback((e: React.DragEvent) => {
    if (!subPanelOpen) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, [subPanelOpen]);

  const handleCellDrop = useCallback((e: React.DragEvent, personId: string, dateStr: string, shift: Shift) => {
    if (!subPanelOpen) return;
    e.preventDefault();
    e.stopPropagation();
    if (careOrganisation && noReplacementKeys.has(`${personId}|${dateStr}`)) return;
    const availabilityPayload = e.dataTransfer.getData('candidateAvailability');
    let availabilityCandidate: SubstituteCandidate | undefined;
    if (availabilityPayload) {
      try {
        const source = JSON.parse(availabilityPayload) as { candidateId?: string; dateStr?: string };
        if (source.dateStr !== dateStr || dateStr < TODAY_STR) return;
        availabilityCandidate = panelCandidates.find(candidate => candidate.id === source.candidateId);
        if (!availabilityCandidate) return;
        const available = getSubAvailability(availabilityCandidate.id, parseDate(dateStr), effectiveAvailabilityOverrides, substituteAbsences);
        const bookings = candidateBookings[availabilityCandidate.id] ?? [];
        if (!available || subAvailPct(available, shift) === 0 || candidateHasRestConflict(availabilityCandidate.id, parseDate(dateStr), shift, bookings, effectiveAvailabilityOverrides)) return;
        if (bookings.some(booking => booking.dateStr === dateStr)) return;
      } catch { return; }
    }
    const ids = (() => {
      try { return JSON.parse(e.dataTransfer.getData('substituteIds')) as string[]; } catch { return []; }
    })();
    const fallbackId = e.dataTransfer.getData('substituteId');
    const requestedIds = isActivityTimelineScenario && !alwaysShowResourceNeeds ? ids.slice(0, 1) : ids;
    const selected = availabilityCandidate ? [availabilityCandidate] : panelCandidates.filter(sub => requestedIds.includes(sub.id) || (!ids.length && sub.id === fallbackId));
    if (!selected.length) return;
    const remainingPass = remainingPasses.find(pass => pass.id === personId && pass.dateStr === dateStr);
    if (alwaysShowResourceNeeds) {
      if (remainingPass) {
        handleCreateCandidateRequest(selected, remainingPass.id, dateStr, remainingPass.shift, 'substitute', 'Pass kvar', 'Vikarie', true);
        return;
      }
      const alreadyStaffed = fills.some(fill => fill.personId === personId && fill.dateStr === dateStr);
      const activeNeed = resourceNeeds.find(need => need.personId === personId && need.dateStr === dateStr && need.status !== 'Borttaget');
      const fillType = activeNeed ? activeNeed.source === 'pass' ? 'extra' : 'substitute' : vacancyKeys.includes(`${personId}|${dateStr}`) && !alreadyStaffed ? 'substitute' : 'extra';
      const employee = employees.find(item => item.id === personId);
      handleCreateCandidateRequest(selected, personId, dateStr, shift, fillType, employee?.name, employee?.role, true);
      return;
    }
    if (remainingPass) {
      openConfirm(selected, personId, dateStr, remainingPass.shift, 'substitute', {
        targetType: 'pass',
        targetUnit: remainingPass.unit,
        targetRemainingPassId: remainingPass.id,
        unitLocked: true,
      });
      return;
    }
    const fillType = vacancyKeys.includes(`${personId}|${dateStr}`) ? 'substitute' : 'extra';
    openConfirm(selected, personId, dateStr, shift, fillType, { targetType: 'pass' });
  }, [subPanelOpen, openConfirm, vacancyKeys, isActivityTimelineScenario, alwaysShowResourceNeeds, careOrganisation, noReplacementKeys, panelCandidates, remainingPasses, handleCreateCandidateRequest, employees, fills, resourceNeeds, effectiveAvailabilityOverrides, substituteAbsences, candidateBookings]);

  const handleSchedulePassDragStart = useCallback((event: React.DragEvent, personId: string, dateStr: string, shift: Shift) => {
    if (!resourceNeedPrototype) return;
    const payload = JSON.stringify({ personId, dateStr, shift });
    event.dataTransfer.setData('resourceNeedPass', payload);
    event.dataTransfer.setData('text/plain', payload);
    event.dataTransfer.effectAllowed = 'copy';
  }, [resourceNeedPrototype]);

  const handleResourceNeedDrop = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!resourceNeedPrototype) return;
    try {
      const dragPayload = event.dataTransfer.getData('resourceNeedPass') || event.dataTransfer.getData('text/plain');
      if (!dragPayload) return;
      const target = JSON.parse(dragPayload) as { personId?: string; dateStr?: string; shift?: Shift };
      if (target.personId && target.dateStr && target.shift) createResourceNeed(target.personId, target.dateStr, target.shift, undefined, careOrganisation ? 'vakans' : 'pass');
    } catch {
      // Ignore drops from other draggable elements.
    }
  }, [careOrganisation, createResourceNeed, resourceNeedPrototype]);

  // ── Sub rows (substitutes / extra staff) ──
  const getSubRows = useCallback((empId: string) =>
    fills
      .filter(f => f.personId === empId)
      .map(f => {
        const shift = getScheduleShift(empId, parseDate(f.dateStr), 'alla');
        if (!shift) return null;
        return { key:`${empId}-${f.dateStr}-${f.person.name}`, name:f.person.name, role:f.person.role, dateStr:f.dateStr, shift };
      })
      .filter(Boolean) as Array<{ key:string; name:string; role:string; dateStr:string; shift:Shift }>,
  [fills, getScheduleShift]);

  const isResourceNeedAcute = useCallback((need: ResourceNeed) =>
    need.dateStr === TODAY_STR || isAkutShift(need.personId, need.dateStr, selectedOrganisation),
  [selectedOrganisation]);
  const visibleResourceNeeds = careOrganisation ? resourceNeeds.filter(need =>
    careAccessibleUnitIds.has(careItemUnitId(need) ?? '')) : resourceNeeds;
  const visibleResourceOrders = careOrganisation ? resourceOrders.filter(order =>
    careAccessibleUnitIds.has(careItemUnitId(order) ?? '')) : resourceOrders;
  const selectedCareUnitIds = new Set(filteredEmployees.map(employee => employee.unitId).filter((id): id is string => Boolean(id)));
  const selectedCarePersonIds = new Set(filteredEmployees.map(employee => employee.id));
  const scheduleResourceNeeds = careOrganisation ? visibleResourceNeeds.filter(need =>
    selectedCareUnitIds.has(careItemUnitId(need) ?? '')) : visibleResourceNeeds;
  const scheduleResourceOrders = careOrganisation ? visibleResourceOrders.filter(order =>
    selectedCareUnitIds.has(careItemUnitId(order) ?? '')) : visibleResourceOrders;
  const scheduleOrgOptions = careOrganisation ? resourceBoardOrgOptions.filter(option => option.personIds.some(id =>
    selectedCarePersonIds.has(id)) || option.unitIds?.some(id => selectedCareUnitIds.has(id))) : resourceBoardOrgOptions;
  const openCreateVacancy = (unitId?: string) => {
    if (!careOrganisation || !careCanAssess) return;
    const preferred = unitId && careAccessibleUnitIds.has(unitId) ? unitId
      : selectedCareUnitIds.size === 1 ? [...selectedCareUnitIds][0]
        : selectedCarePersona.unitIds?.find(id => careAccessibleUnitIds.has(id)) ?? careAccessibleUnits[0]?.id;
    if (preferred) setNewVacancyUnitId(preferred);
  };
  const activeResourceOrders = visibleResourceOrders.filter(order => order.status !== 'Avbruten');
  const activeResourceOrderIds = new Set(activeResourceOrders.map(order => order.id));
  const resourceNeedBoardCount = activeResourceOrders.length
    + (careOrganisation ? collapseCareNeedSeries(visibleResourceNeeds.filter(need => need.status !== 'Borttaget'
      && !activeResourceOrderIds.has(`resource-order-${need.id}`))).length
      : visibleResourceNeeds.filter(need => need.status !== 'Borttaget' && !activeResourceOrderIds.has(`resource-order-${need.id}`)).length);

  const passDetailAvailability = careOrganisation && detailState
    && substituteAvailabilityOverrides[substituteAvailabilityKey(internalCandidateId(detailState.empId), detailState.dateStr)]
    ? getSubAvailability(internalCandidateId(detailState.empId), parseDate(detailState.dateStr), effectiveAvailabilityOverrides, substituteAbsences)
    : null;
  const passDetailTimeline = detailState && passDetailSchedule ? <div className="schema-pass-detail-schedule" aria-label={`Pass och aktiviteter ${fmtDay(parseDate(detailState.dateStr))}`}>
    <div className="schema-pass-detail-schedule-heading"><strong>Pass och aktiviteter</strong><span>{detailState.shift.start}–{detailState.shift.end}</span>
      <small>Högerklicka på passet eller en aktivitet för åtgärder</small></div>
    <div className={`schema-pass-detail-chart${detailState.color !== 'past' && detailState.dateStr >= TODAY_STR ? ' schema-ctx-cell' : ''}`}
      data-person-id={detailState.empId} data-date-str={detailState.dateStr} data-ctx-type={passDetailContextType}
      data-activities={JSON.stringify(passDetailSchedule.activities)}>
      {passDetailAvailability && <DayCellBand {...availabilityInterval(passDetailAvailability)} tone="available" portion="start" />}
      {careOrganisation && isPartialAbsence(detailState.empId, detailState.dateStr)
        && getAbsenceInterval(detailState.empId, detailState.dateStr)
        && <DayCellBand start={getAbsenceInterval(detailState.empId, detailState.dateStr)!.start}
          end={getAbsenceInterval(detailState.empId, detailState.dateStr)!.end} tone="absence" portion="start" />}
      <div className="schema-pass-detail-time-axis" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      <ActivityTimelineCell shift={detailState.shift} activities={passDetailSchedule.activities} activityFills={activityFills}
        availability={passDetailAvailability} absenceLabel={passDetailSchedule.absenceLabel}
        absenceInterval={getAbsenceInterval(detailState.empId, detailState.dateStr)}
        noReplacement={passDetailNoReplacement}
        statusLabel={passDetailNoReplacement || passDetailResourceNeed || passDetailOrder ? passDetailStatusLabel : undefined}
        assignedSubstituteName={passDetailAssignedPerson?.name}
        resourceNeedSource={passDetailResourceNeed?.source}
        resourceNeedDisplayStatus={passDetailStatusLabel} resourceNeedHandler={passDetailOrder?.handledBy ?? passDetailResourceNeed?.handledBy}
        isOrdered={Boolean(passDetailOrder && passDetailOrder.status !== 'Tillsatt')}
        resourceStatus={Boolean(passDetailResourceNeed || passDetailOrder)}
        isPast={detailState.dateStr < TODAY_STR} hospitalMode={alwaysShowResourceNeeds} careMode={careOrganisation}
        selectedActivityId={highlightedScheduleObject?.personId === detailState.empId && highlightedScheduleObject.dateStr === detailState.dateStr
          ? highlightedScheduleObject.activityId : undefined}
        onPassDragStart={resourceNeedPrototype ? (event, shift) => handleSchedulePassDragStart(event, detailState.empId, detailState.dateStr, shift) : undefined}
        onPassDragOver={handleCellDragOver}
        onPassDrop={(event, shift) => handleCellDrop(event, detailState.empId, detailState.dateStr, shift)} />
      {detailState.color !== 'past' && detailState.dateStr >= TODAY_STR && <ContextKebabButton className="schema-context-kebab-cell" targetSelector=".schema-ctx-cell" label={`Fler åtgärder för passet ${detailState.dateStr}`} />}
      <div className="schema-pass-detail-activity-list">
        {passDetailSchedule.activities.length ? passDetailSchedule.activities.map(activity => <div key={activity.id}
          className="schema-pass-detail-activity-item" data-activity-id={activity.id} data-activity-kind={activity.kind}
          data-activity-label={activity.label} data-activity-start={activity.start} data-activity-end={activity.end}
          data-activity-actionable="true" title={`Högerklicka för åtgärder: ${activity.label} ${activity.start}–${activity.end}`}>
          <i className={`person-activity-schedule-swatch ${(careOrganisation ? CARE_ACTIVITY_TYPES : alwaysShowResourceNeeds ? HOSPITAL_ACTIVITY_TYPES : PRESCHOOL_ACTIVITY_TYPES)[activity.kind].className}`} aria-hidden="true" />
          <span>{activity.label}</span><time>{activity.start}–{activity.end}</time>
        </div>) : <span className="schema-pass-detail-no-activities">Inga aktiviteter registrerade</span>}
      </div>
    </div>
  </div> : null;

  const personDetailSchedule = personDetailEmployee ? <div className="schema-person-schedule" aria-label={`Schema för ${personDetailEmployee.name}, ${periodLabel(viewStart, period)}`}>
    <div className="schema-person-schedule-caption"><strong>Schema</strong><span>{periodLabel(viewStart, period)}</span>
      {viewType !== 'year-columns' && <small>Välj ett pass för Sjukanmäl · dubbelklicka för passdetaljer · högerklicka för åtgärder</small>}
    </div>
    <div className="schema-person-schedule-scroll">
      <table className={`schema-table schema-person-schedule-table schema-person-schedule-${viewType}`}
        style={{ minWidth: columns.length * (viewType === 'year-columns' ? 100 : 130) }}
        onContextMenuCapture={careOrganisation ? event => handleScheduleContextMenuCapture(event, true) : undefined}
        onMouseDown={careOrganisation ? event => {
          if ((event.shiftKey || event.ctrlKey || event.metaKey) && event.target instanceof Element
            && event.target.closest('td.schema-person-schedule-cell')) event.preventDefault();
        } : undefined}>
        <thead><tr>{columns.map(column => <th key={toDateStr(column.date)} className={`${column.isWeekend ? 'schema-weekend-header ' : ''}${toDateStr(column.date) === TODAY_STR ? 'schema-today-header' : ''}`}
          onDoubleClick={viewType === 'month-columns' ? () => openSchedulePeriod('vecka', monWeekStart(column.date))
            : viewType === 'year-columns' ? () => openSchedulePeriod('manad', monthStart(column.date)) : undefined}>
          <span className="schema-col-main">{column.header}</span>{column.subHeader && <span className="schema-col-sub">{column.subHeader}</span>}
        </th>)}</tr></thead>
        <tbody><tr>{columns.map(column => {
          const dateStr = toDateStr(column.date);
          if (viewType === 'year-columns') {
            const count = monthShiftCount(personDetailEmployee.id, column.date.getFullYear(), column.date.getMonth(), selectedPass);
            const absences = monthAbsenceCount(personDetailEmployee.id, column.date.getFullYear(), column.date.getMonth());
            const openMonth = () => openSchedulePeriod('manad', monthStart(column.date));
            return <td key={dateStr} className="schema-person-schedule-month-summary" tabIndex={0} role="button"
              title="Dubbelklicka för att visa månadens dagar" onDoubleClick={openMonth}
              onKeyDown={event => { if (event.key === 'Enter') openMonth(); }}>
              <strong>{count}</strong><span>pass</span>{absences > 0 && <small>{absences} frånvaro</small>}
            </td>;
          }
          const shift = getScheduleShift(personDetailEmployee.id, column.date, selectedPass);
          const key = `${personDetailEmployee.id}|${dateStr}`;
          const previousDate = addDays(column.date, -1);
          const previousDateStr = toDateStr(previousDate);
          const previousShift = alwaysShowResourceNeeds && (selectedPass === 'alla' || selectedPass === 'natt')
            ? getScheduleShift(personDetailEmployee.id, previousDate, 'alla') : null;
          const nightCarryColor = previousShift?.type === 'night'
            ? getColorScheme(personDetailEmployee.id, previousDateStr, fills, vacancyKeys) : null;
          const isAbsent = Boolean(RUNTIME_ABSENCE_SHIFTS[key]);
          const isAbsentDay = careOrganisation && Boolean(RUNTIME_ABSENCE_DAYS[key]);
          const partialAbsence = isPartialAbsence(personDetailEmployee.id, dateStr);
          const fullDayAbsence = isAbsentDay && !partialAbsence;
          const isVacant = vacancyKeys.includes(key);
          const ctxType: ContextTargetType | undefined = shift ? isAbsent ? isVacant ? 'vacant' : 'absence' : 'normal' : undefined;
          const color = shift ? getColorScheme(personDetailEmployee.id, dateStr, fills, vacancyKeys) : 'normal';
          const fill = fills.find(item => item.personId === personDetailEmployee.id && item.dateStr === dateStr);
          const candidateId = internalCandidateId(personDetailEmployee.id);
          const selfAvailability = !fullDayAbsence && (!shift || Boolean(substituteAvailabilityOverrides[substituteAvailabilityKey(candidateId, dateStr)]))
            ? getSubAvailability(candidateId, column.date, effectiveAvailabilityOverrides, substituteAbsences) : null;
          const previousAvailability = (!getScheduleShift(personDetailEmployee.id, previousDate, 'alla')
            || Boolean(substituteAvailabilityOverrides[substituteAvailabilityKey(candidateId, previousDateStr)]))
            ? getSubAvailability(candidateId, previousDate, effectiveAvailabilityOverrides, substituteAbsences) : null;
          const carryInAvailability = !fullDayAbsence && carriesAvailabilityToNextDay(previousAvailability) ? previousAvailability : null;
          const assignedPass = fills.find(item => item.substituteId === candidateId && item.dateStr === dateStr);
          const assignedActivity = Object.values(activityFills).find(item => item.substituteId === candidateId && item.dateStr === dateStr);
          const bookedAssignment = assignedActivity
            ? { start: assignedActivity.shift.start, end: assignedActivity.shift.end, name: assignedActivity.substituteName }
            : assignedPass?.shift ? { start: assignedPass.shift.start, end: assignedPass.shift.end, name: assignedPass.person.name } : undefined;
          const need = resourceNeedPrototype ? resourceNeeds.find(item => item.personId === personDetailEmployee.id && item.dateStr === dateStr && item.status !== 'Borttaget') : undefined;
          const needOrder = need ? resourceOrders.find(item => item.id === `resource-order-${need.id}` && item.status !== 'Avbruten') : undefined;
          const order = needOrder ?? resourceOrders.find(item => item.personId === personDetailEmployee.id && item.dateStr === dateStr && item.status !== 'Avbruten');
          const status = noReplacementKeys.has(key) ? 'Ersätt ej' : order?.status ?? need?.workflowStatus ?? need?.status;
          const activities = shift ? getCellActivities(personDetailEmployee.id, column.date) : [];
          const visibleActivities = activities.filter(activity => timeToMinutes(activity.end) <= timeToMinutes(activity.start)
            || selectedActivityFilters.length === 0 || selectedActivityFilters.includes(activity.kind));
          const openPass = () => {
            if (!shift) return;
            setPersonDetailId(null);
            handleOpenDetail(personDetailEmployee.id, personDetailEmployee.name, personDetailEmployee.role, dateStr, shift,
              careOrganisation && isAbsent ? 'absence' : color);
          };
          const hasMessages = messageEntities.has(`pass:${key}`);
          const unread = unreadMessageEntities.has(`pass:${key}`);
          return <td key={dateStr} data-feedback-anchor={`person-detail-cell:${personDetailEmployee.id}:${dateStr}`}
            data-person-id={personDetailEmployee.id} data-date-str={dateStr} data-ctx-type={ctxType}
            data-activities={JSON.stringify(activities)} aria-selected={selectedScheduleCellKeySet.has(key)}
            className={['schema-person-schedule-cell', 'schema-day-cell',
              'schema-activity-timeline-cell', isAbsentDay || isAbsent ? 'schema-absence-cell' : '', partialAbsence ? 'schema-partial-absence-cell' : '', viewType === 'month-columns' ? 'schema-month-col-cell' : '',
              column.isWeekend ? 'schema-weekend-cell' : '', dateStr === TODAY_STR ? 'schema-today-col' : '',
              ctxType ? 'schema-ctx-cell' : '', selectedScheduleCellKeySet.has(key) ? 'schema-grid-cell-selected' : '',
              personDetailDate === dateStr ? 'schema-person-schedule-date-selected' : '',
            ].filter(Boolean).join(' ')} tabIndex={0}
            onClick={event => { setPersonDetailDate(shift ? dateStr : ''); handleScheduleCellClick(event, personDetailEmployee.id, dateStr); }}
            onDoubleClick={openPass}
            onKeyDown={event => {
              if (event.key === 'Enter') { event.preventDefault(); openPass(); }
              if (event.key === ' ' && !event.repeat) { event.preventDefault(); event.currentTarget.click(); }
              if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                event.preventDefault();
                const bounds = event.currentTarget.getBoundingClientRect();
                event.currentTarget.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: bounds.left + 20, clientY: bounds.bottom }));
              }
            }}>
            {selfAvailability && !bookedAssignment && <DayCellBand {...availabilityInterval(selfAvailability)} tone="available" portion="start" />}
            {carryInAvailability && !bookedAssignment && <DayCellBand {...availabilityInterval(carryInAvailability)} tone="available" portion="carry" />}
            {partialAbsence && <DayCellBand start={getAbsenceInterval(personDetailEmployee.id, dateStr)!.start}
              end={getAbsenceInterval(personDetailEmployee.id, dateStr)!.end} tone="absence" portion="start" />}
            {nightCarryColor === 'absence' && getAbsenceInterval(personDetailEmployee.id, previousDateStr)
              && <DayCellBand start={getAbsenceInterval(personDetailEmployee.id, previousDateStr)!.start}
                end={getAbsenceInterval(personDetailEmployee.id, previousDateStr)!.end} tone="absence" portion="carry" />}
            <MessageIndicator hasMessages={hasMessages} unread={unread} className="schema-new-message-indicator-cell" />
            {ctxType && <ContextKebabButton className="schema-context-kebab-cell" targetSelector=".schema-ctx-cell" label={`Fler åtgärder för ${personDetailEmployee.name}, ${dateStr}`} />}
            <ActivityTimelineCell shift={shift} activities={visibleActivities} activityFills={activityFills}
                  availability={selfAvailability} carryInAvailability={carryInAvailability} bookedAssignment={bookedAssignment}
                  absenceLabel={getAbsenceCaption(personDetailEmployee.id, dateStr)}
                  absenceInterval={getAbsenceInterval(personDetailEmployee.id, dateStr)}
                  noReplacement={noReplacementKeys.has(key)}
                  vacancyLabel={need ? undefined : isVacant ? 'Resursbehov' : undefined} statusLabel={status}
                  assignedSubstituteName={need?.assignedSubstituteName ?? fill?.person.name}
                  resourceNeedCreatedBy={need?.createdBy} resourceNeedSource={need?.source}
                  resourceNeedDisplayStatus={status} resourceNeedHandler={order?.handledBy ?? need?.handledBy}
                  isOrdered={Boolean(order && order.status !== 'Tillsatt')} resourceStatus={Boolean(need || order)}
                  isPast={dateStr < TODAY_STR} hospitalMode={alwaysShowResourceNeeds} careMode={careOrganisation}
                  selectedActivityId={highlightedScheduleObject?.personId === personDetailEmployee.id && highlightedScheduleObject.dateStr === dateStr ? highlightedScheduleObject.activityId : undefined}
                  carryInShift={nightCarryColor ? previousShift : null}
                  carryInActivities={nightCarryColor ? getCellActivities(personDetailEmployee.id, previousDate).filter(activity => timeToMinutes(activity.end) <= timeToMinutes(activity.start)) : []}
                  carryInAbsenceLabel={nightCarryColor === 'absence' ? getAbsenceCaption(personDetailEmployee.id, previousDateStr) : undefined}
                  carryInVacancyLabel={nightCarryColor === 'vacant' ? 'Resursbehov' : undefined}
                  carryInIsOrdered={Boolean(order && order.status !== 'Tillsatt')} carryInIsPast={previousDateStr < TODAY_STR}
                  onCarryInDoubleClick={nightCarryColor && previousShift ? () => {
                    setPersonDetailId(null);
                    handleOpenDetail(personDetailEmployee.id, personDetailEmployee.name, personDetailEmployee.role, previousDateStr, previousShift, nightCarryColor);
                  } : undefined}
                  onPassDragStart={resourceNeedPrototype ? (event, targetShift) => handleSchedulePassDragStart(event, personDetailEmployee.id, dateStr, targetShift) : undefined}
                  onPassDragOver={handleCellDragOver} onPassDrop={(event, targetShift) => handleCellDrop(event, personDetailEmployee.id, dateStr, targetShift)} />
          </td>;
        })}</tr></tbody>
      </table>
    </div>
  </div> : null;

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <PageLayout title={activeView === 'schema' ? 'Schema' : activeView === 'orders' ? careOrganisation ? 'Beställningsöversikt' : 'Bemanning' : 'Resursbehov'} breadcrumbItems={breadcrumbItems} hideCaseActivityButton={resourceNeedPrototype}>
      <div className="col-12">
        <div className={`schema-page-wrapper${subPanelOpen ? ' schema-page-has-panel' : ''}${alwaysShowResourceNeeds ? ' schema-page-hospital' : ''}`} data-feedback-anchor="schema-page" data-feedback-view-context={`${activeView}:${period}:${toDateStr(viewStart)}`}>

          {alwaysShowResourceNeeds
            ? <VikariehanteringViewSwitcher
                activeView={activeView === 'orders' ? 'orders' : 'schema'}
                orderCount={resourceNeedBoardCount}
                onSelect={(view: VikariehanteringView) => {
                  if (view === 'settings') {
                    sessionStorage.setItem('vikariehantering.orderCount', String(resourceNeedBoardCount));
                    navigateTo('/vikariehantering/installningar');
                  }
                  else setActiveView(view);
                }}
              />
            : <div className="schema-view-switcher" role="tablist" aria-label="Välj vy">
                <button type="button" className={activeView === 'schema' ? 'active' : ''} onClick={() => setActiveView('schema')}><i className="fa-solid fa-calendar-days" /> Schema</button>
                <button type="button" className={activeView === 'orders' ? 'active' : ''} onClick={() => setActiveView('orders')}><i className="fa-solid fa-users" /> {careOrganisation ? 'Beställningsöversikt' : 'Bemanning'} <span>{resourceNeedPrototype ? resourceNeedBoardCount : resourceOrders.length}</span></button>
              </div>}

          {activeView === 'orders' ? (
            <div className="schema-orders-page-view">
              {resourceNeedPrototype
                ? <ResourceOrdersKanban
                    needs={visibleResourceNeeds}
                    orders={visibleResourceOrders}
                    unreadMessageEntities={unreadMessageEntities}
                    messageEntities={messageEntities}
                    orgOptions={resourceBoardOrgOptions} carePermissions={careOrganisation ? { assess: careCanAssess, manage: careCanManage, staff: careCanStaff } : undefined}
                    activityKinds={resourceBoardActivityKinds}
                    hospitalMode={alwaysShowResourceNeeds} careMode={careOrganisation}
                    selectedRoleId={careOrganisation ? 'admin' : selectedRoleId}
                    getActivitiesForPerson={(personId, dateStr) => getCellActivities(personId, parseDate(dateStr))}
                    isAcuteNeed={isResourceNeedAcute}
                    onClose={() => setActiveView('schema')}
                    onAction={handleOrderAction}
                    onNeedAction={handleResourceNeedAction}
                    onOpenNeed={setResourceNeedDetail}
                    onOpenOrder={setOrderDetail}
                    onChooseSubstitute={handleOpenOrderSubstitutePanel}
                    onOpenSubstitute={careCanStaff ? handleOpenSubstituteDetails : undefined}
                    onShowSubstitutes={careCanStaff ? alwaysShowResourceNeeds ? handleOpenCandidatesFromSelection : handleOpenAllSubstitutes : undefined}
                    candidateButtonLabel={alwaysShowResourceNeeds ? 'Kandidater' : undefined}
                    onMoveNeed={handleMoveNeedOnBoard}
                    onMoveOrder={handleMoveOrderOnBoard}
                    onReturnOrderToNeed={handleReturnOrderToNeed}
                    onRegisterResponses={handleRegisterOrderResponses}
                    onTakeBackOrder={handleTakeBackOrder}
                    onOpenSeries={careOrganisation ? openSeriesFromNeeds : undefined}
                    onCreateVacancy={careOrganisation ? openCreateVacancy : undefined}
                  />
                : <ResourceOrdersList orders={visibleResourceOrders} unreadMessageEntities={unreadMessageEntities} messageEntities={messageEntities} selectedOrderId={highlightedOrderId} selectedPersonId={highlightedPersonId} relatedOrderIds={relatedOrderIds} onSelectOrder={selectResourceOrder} onSelectPerson={selectOrderPerson} onClose={() => setActiveView('schema')} onAction={handleOrderAction} onOpenDetails={setOrderDetail} onChooseSubstitute={alwaysShowResourceNeeds ? handleOpenCandidatesFromSelection : handleOpenAllSubstitutes} onOpenSubstitute={careCanStaff ? handleOpenSubstituteDetails : undefined} candidateButtonLabel={alwaysShowResourceNeeds ? 'Kandidater' : undefined} careMode={careOrganisation} />}
            </div>
          ) : activeView === 'resource-needs' ? (
            <div className="schema-orders-page-view">
              <ResourceNeedsList needs={visibleResourceNeeds} orders={visibleResourceOrders} unreadMessageEntities={unreadMessageEntities} messageEntities={messageEntities} orgOptions={resourceBoardOrgOptions} carePermissions={careOrganisation ? { assess: careCanAssess, manage: careCanManage, staff: careCanStaff } : undefined} selectedRoleId={careOrganisation ? 'admin' : selectedRoleId} selectedNeedId={highlightedNeedId} selectedOrderId={highlightedOrderId} relatedNeedIds={relatedNeedIds} relatedOrderIds={relatedOrderIds} onSelectNeed={selectResourceNeed} onSelectOrder={selectResourceOrder} onClose={() => setActiveView('schema')} onOpenDetails={setResourceNeedDetail} onOpenOrder={setOrderDetail} onOpenSubstitute={careCanStaff ? handleOpenSubstituteDetails : undefined} onAction={handleResourceNeedAction} onOrderAction={handleOrderAction} onDropPass={handleResourceNeedDrop} onOrderAll={handleOrderAllResourceNeeds} onAssignAll={isActivityTimelineScenario ? undefined : handleAssignAllResourceNeeds} onOpenSeries={careOrganisation ? openSeriesFromNeeds : undefined} onComment={openNeedComment} onCreateVacancy={careOrganisation ? openCreateVacancy : undefined} getActivitiesForPerson={(personId, dateStr) => getCellActivities(personId, parseDate(dateStr))} />
            </div>
          ) : <>

          {/* Filter bar */}
          <div className="schema-filter-bar">
            <div className="schema-filter-group">
              <TagBox
                dataSource={availableGroups}
                displayExpr="label"
                valueExpr="id"
                value={selectedGroups}
                onValueChanged={e => {
                  const next = e.value ?? [];
                  if (careOrganisation) {
                    setSelectedGroups(next.length === 0 ? [CARE_ALL_GROUP_ID]
                      : next.includes(CARE_ALL_GROUP_ID) && next.length > 1
                        ? selectedGroups.includes(CARE_ALL_GROUP_ID) ? next.filter(id => id !== CARE_ALL_GROUP_ID) : [CARE_ALL_GROUP_ID]
                        : next);
                    return;
                  }
                  setSelectedGroups(alwaysShowResourceNeeds && next.length > 1 && next.includes('alla') ? next.filter(id => id !== 'alla') : next);
                }}
                placeholder={careOrganisation ? 'Välj omsorgsenhet eller område...' : 'Välj urval...'}
                showSelectionControls={true}
                multiline={false}
                stylingMode="outlined"
                width={310}
              />
            </div>
            {hasActivityTimeline && <TagBox
              dataSource={careOrganisation ? CARE_ACTIVITY_FILTERS : alwaysShowResourceNeeds ? HOSPITAL_ACTIVITY_FILTERS : PRESCHOOL_ACTIVITY_FILTERS}
              displayExpr="label"
              valueExpr="id"
              inputAttr={{ 'aria-label': 'Filtrera aktivitetstyper' }}
              value={selectedActivityFilters}
              onValueChanged={event => setSelectedActivityFilters((event.value ?? []) as ActivityFilterKind[])}
              placeholder="Aktiviteter"
              showSelectionControls={true}
              showClearButton={true}
              showDropDownButton={true}
              maxDisplayedTags={1}
              applyValueMode="instantly"
              multiline={false}
              stylingMode="outlined"
              width={165}
            />}
            {!alwaysShowResourceNeeds && <button
              className="btn-secondary schema-vikarie-open-btn"
              onClick={handleOpenAllSubstitutes}
            >
              <i className="fa-solid fa-user-group" />
              Visa vikarier
            </button>}
            {showPassTypeFilter && <SelectBox
              dataSource={passTypeOptions}
              displayExpr="label"
              valueExpr="id"
              value={selectedPass}
              onValueChanged={e => setSelectedPass(e.value)}
              width={alwaysShowResourceNeeds ? 165 : 180}
              stylingMode="outlined"
            />}
            <TextBox
              placeholder="Textfilter"
              value={textFilter}
              onValueChanged={e => setTextFilter(e.value ?? '')}
              width={240}
              stylingMode="outlined"
            />
            {alwaysShowResourceNeeds && <div className="schema-filter-inline-checks">
              <CheckBox value={showAbsences} onValueChanged={e => setShowAbsences(Boolean(e.value))} text="Visa Frånvaro" />
              <CheckBox value={showResourceNeeds} onValueChanged={e => setShowResourceNeeds(Boolean(e.value))} text="Visa resursbehov" />
            </div>}
            <div className="schema-filter-spacer" />
            {resourceNeedPrototype && automation && (
              <label className="schema-automation-control">
                <i className="fa-solid fa-robot" />
                <span>Automatik</span>
                <select
                  aria-label="Automatikläge"
                  value={automation.automationMode}
                  onChange={event => automation.setAutomationMode(event.target.value as 'off' | 'always' | 'off-hours' | 'free-then-confirm')}
                >
                  <option value="off">Av</option>
                  <option value="always">Alltid på</option>
                  <option value="off-hours">Utanför kontorstid</option>
                  <option value="free-then-confirm">Gratis automatiskt, fråga om kostnad</option>
                </select>
                <span className={`automation-status-dot ${automation.isAutomationActive ? 'active' : ''}`} title={automation.isAutomationActive ? 'Automatik aktiv' : 'Automatik av'} />
              </label>
            )}
          </div>

          {/* Checkboxes for the other schedule scenarios */}
          {!alwaysShowResourceNeeds && <div className="schema-filter-checks">
            {!alwaysShowResourceNeeds && <CheckBox value={showVacancies} onValueChanged={e => setShowVacancies(e.value)} text={resourceNeedPrototype ? 'Visa frånvaro och resursbehov' : 'Visa bara resursbehov'} />}
            {resourceNeedPrototype && !alwaysShowResourceNeeds && (
              <div className="schema-orders-toggle">
                <CheckBox value={showResourceNeeds} onValueChanged={e => {
                  const visible = Boolean(e.value);
                  setShowResourceNeeds(visible);
                  if (visible) setShowOrders(false);
                }} text="Visa resursbehov" />
                <span className="schema-orders-count schema-resource-needs-count">{resourceNeeds.filter(need => need.status !== 'Borttaget').length}</span>
              </div>
            )}
            {!alwaysShowResourceNeeds && <div className="schema-orders-toggle">
              <CheckBox
                value={showOrders}
                onValueChanged={e => {
                  const visible = Boolean(e.value);
                  setShowOrders(visible);
                  if (visible && resourceNeedPrototype) setShowResourceNeeds(false);
                }}
                text="Visa beställningar"
              />
              {positiveResponseCount > 0 && <span className="schema-orders-response-badge" title={`${positiveResponseCount} positiv${positiveResponseCount === 1 ? 't svar' : 'a svar'}`}>
                {positiveResponseCount}
              </span>}
            </div>}
            {!alwaysShowResourceNeeds && <div className="schema-org-legend" aria-label="Förklaring av sammanfattning">
              <span><i className="schema-org-legend-dot schema-org-legend-present" />På plats</span>
              <span><i className="schema-org-legend-dot schema-org-legend-absent" />Frånvarande</span>
              <small>Gruppceller: på plats / frånvarande</small>
            </div>}
          </div>}

          {/* Week navigation and the activity key sit directly above the schedule. */}
          <div className="schema-schedule-toolbar">
            <div className="schema-schedule-toolbar-controls">
              <div className="schema-period-nav">
                <button className="schema-period-nav-btn" onClick={() => navigate(-1)} aria-label="Föregående period">
                  <i className="fa-solid fa-chevron-left" />
                </button>
                <span className="schema-period-label">{pLabel}</span>
                <button className="schema-period-nav-btn" onClick={() => navigate(1)} aria-label="Nästa period">
                  <i className="fa-solid fa-chevron-right" />
                </button>
              </div>
              <SelectBox
                dataSource={TIME_PERIODS}
                displayExpr="label"
                valueExpr="id"
                value={period}
                onValueChanged={e => { if (e.event) changePeriod(e.value as PeriodType); }}
                width={155}
                stylingMode="outlined"
              />
              {careOrganisation && selectedScheduleItemCount > 0 && <span className="schema-selection-count" role="status">
                {selectedScheduleItemCount} {selectedScheduleItemCount === 1 ? 'markerad' : 'markerade'}
                {selectedScheduleCellKeys.some(key => !columns.some(column => key.endsWith(`|${toDateStr(column.date)}`))) && ' · även i andra perioder'}
              </span>}
            </div>
            {hasActivityTimeline && <div className="schema-activity-legend schema-activity-legend-top" aria-label="Aktivitetstyper och tillgänglighet">
              {Object.entries(careOrganisation ? CARE_ACTIVITY_TYPES : alwaysShowResourceNeeds ? HOSPITAL_ACTIVITY_TYPES : PRESCHOOL_ACTIVITY_TYPES).map(([kind, activityType]) => <span key={kind}><i className={`schema-activity-legend-swatch ${activityType.className}`} />{activityType.label}</span>)}
              <span><i className="schema-activity-legend-swatch schema-activity-availability-swatch" />Tillgänglig vikarie</span>
              <span><i className={`schema-activity-legend-swatch schema-activity-absence-swatch${careOrganisation ? ' schema-activity-absence-swatch-care' : ''}`} />Frånvaro</span>
            </div>}
          </div>

          {/* Schedule table with an optional right-hand orders panel. */}
          <div className={`schema-schedule-area${resourceNeedPrototype && (showResourceNeeds || alwaysShowResourceNeeds) ? ' schema-schedule-has-resource-needs' : ''}`}>
          <div className="schema-schedule-main">
          <div ref={mainWrapperRef} className="schema-table-wrapper">
            <table className="schema-table" style={{ minWidth: scheduleTableMinWidth }}
              onContextMenuCapture={careOrganisation ? handleScheduleContextMenuCapture : undefined}
              onMouseDown={careOrganisation ? event => {
                if (!(event.shiftKey || event.ctrlKey || event.metaKey) || !(event.target instanceof Element)) return;
                if (event.target.closest('td.schema-day-cell, td.schema-person-context-cell')
                  && !event.target.closest('button, a, input, select, textarea')) event.preventDefault();
              } : undefined}>
              <colgroup>
                <col style={{ width: EMPLOYEE_COLUMN_WIDTH }} />
                {columns.map((_, index) => <col key={index} style={{ width: viewColumnWidth }} />)}
              </colgroup>
              <thead>
                <tr>
                  <th className="schema-header-cell schema-employee-header">{careOrganisation
                    ? <div className="care-employee-header-sort">
                        <span>Medarbetare</span>
                        <select value={careEmployeeSort} onChange={event => setCareEmployeeSort(event.currentTarget.value as CareEmployeeSortMode)}
                          aria-label="Sortera medarbetare" title={`Pass och frånvaro avser ${fmtDay(careSortDay)}`}>
                          <option value="unit-role">Enhet och roll</option>
                          <option value="day-pass">{careSortDayStr === TODAY_STR ? 'Pass idag först' : `Pass ${fmtShort(careSortDay)} först`}</option>
                          <option value="name">Namn A–Ö</option>
                          <option value="absence">Frånvaro först</option>
                        </select>
                      </div>
                    : isActivityTimelineScenario || alwaysShowResourceNeeds ? 'Medarbetare' : 'Aktivitet / medarbetare'}</th>
                  {columns.map((col, i) => {
                    const ds      = toDateStr(col.date);
                    const isToday = ds === TODAY_STR;
                    const isPast  = ds < TODAY_STR && viewType === 'day-columns';
                    const dailyCoverage = alwaysShowResourceNeeds && viewType === 'day-columns'
                      ? renderPresenceCell(filteredEmployees.map(employee => employee.id), col, 'alla')
                      : null;
                    const dailyTarget = dailyCoverage ? dailyCoverage.present + dailyCoverage.absent : 0;
                    const isNavCol = viewType === 'month-columns' || viewType === 'year-columns';
                    const handleColDblClick = viewType === 'month-columns'
                      ? () => openSchedulePeriod('vecka', monWeekStart(col.date))
                      : viewType === 'year-columns'
                      ? () => openSchedulePeriod('manad', monthStart(col.date))
                      : undefined;
                    return (
                      <th
                        key={i}
                        className={[
                          'schema-header-cell',
                          viewType==='month-columns' ? 'schema-month-col-header' :
                          viewType==='year-columns'  ? 'schema-year-col-header'  : 'schema-day-header',
                          col.isWeekend ? 'schema-weekend-header' : '',
                          isToday ? 'schema-today-header' : '',
                          isPast  ? 'schema-past-header'  : '',
                          isNavCol ? 'schema-col-nav' : '',
                        ].filter(Boolean).join(' ')}
                        onDoubleClick={handleColDblClick}
                        title={
                          viewType === 'month-columns' ? 'Dubbelklicka för att gå till veckovyn' :
                          viewType === 'year-columns'  ? 'Dubbelklicka för att gå till månadsvyn' :
                          undefined
                        }
                      >
                        <span className="schema-col-main">{col.header}</span>
                        {col.subHeader && <span className="schema-col-sub">{col.subHeader}</span>}
                        {dailyCoverage && <span className="schema-col-staffing-count" title="På plats / börvärde"><i className="fa-solid fa-user" aria-hidden="true" />{dailyCoverage.present} av {dailyTarget}</span>}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {scheduleRows.map(row => {
                  if (row.type === 'group') return renderOrganisationRow(row.group);
                  if (row.type === 'remaining-pass') {
                    const pass = row.pass;
                    const isVacant = !pass.assignedSubstituteId;
                    const resourceNeed = resourceNeedPrototype
                      ? resourceNeeds.find(need => need.personId === pass.id && need.dateStr === pass.dateStr && need.status !== 'Borttaget')
                      : undefined;
                    const resourceNeedOrder = resourceNeed
                      ? resourceOrders.find(order => order.id === `resource-order-${resourceNeed.id}`)
                      : undefined;
                    const activeResourceNeedOrder = resourceNeedOrder?.status !== 'Avbruten' ? resourceNeedOrder : undefined;
                    const resourceNeedDisplayStatus = activeResourceNeedOrder?.status ?? resourceNeed?.workflowStatus ?? resourceNeed?.status;
                    const resourceNeedHandler = activeResourceNeedOrder?.handledBy ?? resourceNeed?.handledBy;
                    const passActivities = pass.activities.filter(activity => selectedActivityFilters.length === 0
                      || selectedActivityFilters.includes(activity.kind));
                    return (
                      <tr key={pass.id} className="schema-table-row">
                        <td className="schema-employee-cell schema-org-employee-cell" style={{ paddingLeft: alwaysShowResourceNeeds ? 12 : 106 }}>
                          <span className="schema-employee-name">Resursbehov</span>
                          <span className="schema-employee-role">Pass kvar</span>
                        </td>
                        {columns.map((column, index) => {
                          const dateStr = toDateStr(column.date);
                          const isTargetDay = dateStr === pass.dateStr;
                          const isPast = dateStr < TODAY_STR;
                          return <td key={`${pass.id}-${index}`} data-feedback-anchor={`remaining-pass:${pass.id}:${dateStr}`} className={[
                            'schema-day-cell', 'schema-activity-timeline-cell',
                            viewType === 'month-columns' ? 'schema-month-col-cell' : '',
                            column.isWeekend ? 'schema-weekend-cell' : '',
                            dateStr === TODAY_STR ? 'schema-today-col' : '',
                            isTargetDay && isVacant ? 'schema-ctx-cell' : '',
                            highlightedScheduleObject?.personId === pass.id && highlightedScheduleObject.dateStr === dateStr && !highlightedScheduleObject.activityId ? isPrimaryScheduleSelection ? 'schema-schedule-object-selected' : 'schema-schedule-object-related' : isCandidateBookingRelatedToSchedule(pass.id, dateStr) ? 'schema-schedule-object-related' : '',
                          ].filter(Boolean).join(' ')}
                            data-person-id={isTargetDay ? pass.id : undefined}
                            data-date-str={isTargetDay ? dateStr : undefined}
                            data-ctx-type={isTargetDay && isVacant ? 'vacant' : undefined}
                            onClick={event => selectScheduleObject(pass.id, dateStr, event.target)}
                            onDoubleClick={isTargetDay ? () => handleOpenDetail(pass.id, 'Pass kvar', pass.unit, dateStr, pass.shift, isVacant ? 'vacant' : 'filled') : undefined}>
                            <MessageIndicator hasMessages={messageEntities.has(`pass:${pass.id}|${dateStr}`)} unread={unreadMessageEntities.has(`pass:${pass.id}|${dateStr}`)} className="schema-new-message-indicator-cell" />
                            {isTargetDay && isVacant && <ContextKebabButton className="schema-context-kebab-cell" targetSelector=".schema-ctx-cell" label={`Fler åtgärder för resursbehov, ${dateStr}`} />}
                            {isTargetDay && <ActivityTimelineCell
                              shift={pass.shift}
                              activities={passActivities}
                              activityFills={activityFills}
                              availability={null}
                              vacancyLabel={resourceNeed ? undefined : pass.assignedSubstituteId ? undefined : 'Resursbehov'}
                              statusLabel={resourceNeed ? undefined : pass.assignedSubstituteId ? `Tillsatt · ${pass.assignedSubstituteName ?? ''}` : undefined}
                              assignedSubstituteName={resourceNeed?.assignedSubstituteName ?? pass.assignedSubstituteName}
                              resourceNeedCreatedBy={resourceNeed?.createdBy}
                              resourceNeedSource={resourceNeed?.source}
                              resourceNeedDisplayStatus={resourceNeedDisplayStatus}
                              resourceNeedHandler={resourceNeedHandler}
                              isOrdered={Boolean(activeResourceNeedOrder && activeResourceNeedOrder.status !== 'Tillsatt')}
                              resourceStatus={Boolean(resourceNeed)}
                              isPast={isPast}
                              selectedActivityId={highlightedScheduleObject?.personId === pass.id && highlightedScheduleObject.dateStr === dateStr ? highlightedScheduleObject.activityId : undefined}
                              onPassDragOver={handleCellDragOver}
                              onPassDrop={(event, targetShift) => handleCellDrop(event, pass.id, dateStr, targetShift)}
                            />}
                          </td>;
                        })}
                      </tr>
                    );
                  }
                  const emp = row.employee;
                  const subRows = viewType === 'day-columns' && !alwaysShowResourceNeeds ? getSubRows(emp.id) : [];
                  const employeeIndex = employees.findIndex(employee => employee.id === emp.id);
                  const hasPoolInView = !careOrganisation && columns.some(column => hasPoolDuty(employeeIndex, column.date));
                  return (
                    <React.Fragment key={emp.id}>
                      {/* Employee row */}
                      <tr className="schema-table-row">
                        <td
                          className={`schema-employee-cell schema-org-employee-cell schema-person-context-cell${alwaysShowResourceNeeds ? ' schema-preschool-employee-cell' : ''}${highlightedPersonId === emp.id ? ' schema-schedule-person-selected' : ''}${selectedSchedulePersonIdSet.has(emp.id) ? ' schema-grid-person-selected' : ''}`}
                          data-feedback-anchor={`schedule-person:${emp.id}`}
                          style={{ paddingLeft: careOrganisation ? 12 : alwaysShowResourceNeeds ? 12 : 106 }}
                          data-person-id={emp.id}
                          onClick={event => handleSchedulePersonClick(event, emp.id)}
                          aria-selected={selectedSchedulePersonIdSet.has(emp.id)}
                          onContextMenu={() => setPersonContextId(emp.id)}
                          onDoubleClick={() => setPersonDetailId(emp.id)}
                          title="Dubbelklicka för persondetaljer, högerklicka för åtgärder"
                        >
                          {alwaysShowResourceNeeds
                            ? <div className="schema-employee-identity">
                                <span className="schema-person-avatar" aria-hidden="true">{initialsFromName(emp.name)}</span>
                                <span className="schema-employee-copy">
                                  <span className={`schema-employee-name${unreadMessageEntities.has(`person:${emp.id}`) ? ' has-unread-message' : ''}`}>{hasPoolInView && <i className="schema-pool-dot" title="Samverkanspass i aktuell period" />} {emp.name} {unreadMessageEntities.has(`person:${emp.id}`) && <NewMessageIndicator className="schema-new-message-indicator-person" />}</span>
                                  <span className="schema-employee-role">{emp.role}</span>
                                  {careOrganisation
                                    ? <span className="schema-care-employee-unit" title={`${emp.department}, ${CARE_REGION_LABELS.get(emp.region!)}`}>
                                        {emp.department}, {CARE_REGION_LABELS.get(emp.region!)}
                                      </span>
                                    : <span className="schema-employee-organisation-chip" title={emp.organisation}><i className="fa-solid fa-location-dot" />{emp.organisation}</span>}
                                </span>
                              </div>
                            : <>
                                <span className={`schema-employee-name${unreadMessageEntities.has(`person:${emp.id}`) ? ' has-unread-message' : ''}`}>{hasPoolInView && <i className="schema-pool-dot" title="Samverkanspass i aktuell period" />} {emp.name} {unreadMessageEntities.has(`person:${emp.id}`) && <NewMessageIndicator className="schema-new-message-indicator-person" />}</span>
                                <span className="schema-employee-role">{emp.role}</span>
                                <span className="schema-employee-dept">{emp.organisation}</span>
                              </>}
                          <ContextKebabButton className="schema-context-kebab-cell" targetSelector=".schema-person-context-cell" label={`Fler åtgärder för ${emp.name}`} />
                        </td>
                        {columns.map((col, ci) => {
                          const ds    = toDateStr(col.date);
                          const hasUnreadPassMessage = unreadMessageEntities.has(`pass:${emp.id}|${ds}`);
                          const hasPassMessage = messageEntities.has(`pass:${emp.id}|${ds}`);
                          const shift = getScheduleShift(emp.id, col.date, selectedPass);
                          const previousDate = addDays(col.date, -1);
                          const previousDateStr = toDateStr(previousDate);
                          const previousShift = alwaysShowResourceNeeds && (selectedPass === 'alla' || selectedPass === 'natt')
                            ? getScheduleShift(emp.id, previousDate, 'alla')
                            : null;
                          const nightCarryColor = previousShift?.type === 'night'
                            ? getColorScheme(emp.id, previousDateStr, fills, vacancyKeys)
                            : null;
                          const carryInAbsenceLabel = nightCarryColor === 'absence'
                            ? getAbsenceCaption(emp.id, previousDateStr)
                            : undefined;
                          const previousResourceNeed = resourceNeedPrototype
                            ? resourceNeeds.find(need => need.personId === emp.id && need.dateStr === previousDateStr && need.status !== 'Borttaget')
                            : undefined;
                          const carryInIsOrdered = resourceNeedPrototype && resourceOrders.some(order =>
                            order.personId === emp.id && order.dateStr === previousDateStr && order.status !== 'Tillsatt' && order.status !== 'Avbruten',
                          );
                          const carryInVacancyLabel = nightCarryColor === 'vacant'
                            ? 'Resursbehov'
                            : undefined;
                          const carryInAssignedSubstituteName = previousResourceNeed?.assignedSubstituteName
                            ?? fills.find(fill => fill.personId === emp.id && fill.dateStr === previousDateStr)?.person.name;

                          /* Year view */
                          if (viewType === 'year-columns') {
                            const y2  = col.date.getFullYear();
                            const m2  = col.date.getMonth();
                            const cnt = monthShiftCount(emp.id, y2, m2, selectedPass);
                            const abs = monthAbsenceCount(emp.id, y2, m2);
                            const dim = daysInMonth(y2, m2);
                            const past = isMonthPast(y2, m2);
                            const st  = tenths(cnt, dim);
                            const at  = Math.min(tenths(abs, dim), 10 - st);
                            const sp  = 10 - st - at;
                            const shiftBarCls = past ? 'schema-heat-past' : heatCls(cnt, dim);
                            const absCls = past ? 'schema-yr-absence-past' : 'schema-yr-absence';
                            return (
                              <td
                                key={ci}
                                className={`schema-day-cell schema-year-col-cell schema-col-nav${selectedScheduleCellKeySet.has(`${emp.id}|${ds}`) ? ' schema-grid-cell-selected' : ''}`}
                                data-feedback-anchor={`schedule-cell:${emp.id}:${ds}`}
                                data-person-id={emp.id}
                                data-date-str={ds}
                                onClick={event => handleScheduleCellClick(event, emp.id, ds)}
                                aria-selected={selectedScheduleCellKeySet.has(`${emp.id}|${ds}`)}
                                onDoubleClick={() => openSchedulePeriod('manad', monthStart(col.date))}
                                title="Dubbelklicka för att gå till månadsvyn"
                              >
                                {(cnt > 0 || abs > 0) && (
                                  <div className="schema-year-inner">
                                    <div className="schema-year-bar-flex">
                                      {st > 0 && <div className={`schema-yr-seg ${shiftBarCls} schema-yr-f-${st}`} />}
                                      {at > 0 && <div className={`schema-yr-seg ${absCls} schema-yr-f-${at}`} />}
                                      {sp > 0 && <div className={`schema-yr-seg schema-yr-spacer schema-yr-f-${sp}`} />}
                                    </div>
                                    <span className="schema-heat-count">
                                      {cnt > 0 && `${cnt} pass`}
                                      {cnt > 0 && abs > 0 && ' · '}
                                      {abs > 0 && <span className="schema-heat-count-abs">{abs} fr.</span>}
                                    </span>
                                  </div>
                                )}
                              </td>
                            );
                          }

                          const hasFill  = fills.some(f => f.personId===emp.id && f.dateStr===ds);
                          const employeeFill = fills.find(f => f.personId === emp.id && f.dateStr === ds);
                          const absenceKey = `${emp.id}|${ds}`;
                          const isAbsent  = !!RUNTIME_ABSENCE_SHIFTS[absenceKey];
                          const isAbsentDay = careOrganisation && Boolean(RUNTIME_ABSENCE_DAYS[absenceKey]);
                          const partialAbsence = isPartialAbsence(emp.id, ds);
                          const fullDayAbsence = isAbsentDay && !partialAbsence;
                          const absenceInterval = getAbsenceInterval(emp.id, ds);
                          const absenceCaption = getAbsenceCaption(emp.id, ds);
                          const isVacant  = vacancyKeys.includes(absenceKey);
                          const ctxType: ContextTargetType | undefined = shift
                            ? (isAbsent ? (isVacant ? 'vacant' : 'absence') : 'normal')
                            : undefined;
                          const color    = shift ? getColorScheme(emp.id, ds, fills, vacancyKeys) : 'normal';
                          const passInfo = getShiftPassInfo(emp.id, ds, selectedOrganisation);
                          const akut     = isAkutShift(emp.id, ds, selectedOrganisation) && color === 'vacant';
                          const resourceOrder = resourceOrders.find(order => order.personId === emp.id && order.dateStr === ds);
                          const resourceNeed = resourceNeedPrototype
                            ? resourceNeeds.find(need => need.personId === emp.id && need.dateStr === ds && need.status !== 'Borttaget')
                            : undefined;
                          const resourceNeedOrder = resourceNeed
                            ? resourceOrders.find(order => order.id === `resource-order-${resourceNeed.id}`)
                            : undefined;
                          const activeResourceNeedOrder = resourceNeedOrder?.status !== 'Avbruten' ? resourceNeedOrder : undefined;
                          const activeScheduleOrder = activeResourceNeedOrder
                            ?? (resourceNeedPrototype && resourceOrder?.status !== 'Avbruten' ? resourceOrder : undefined);
                          const cellColor: ColorScheme = isAbsent
                            ? 'absence'
                            : resourceNeedPrototype && ds < TODAY_STR
                            ? 'past'
                            : resourceNeed || activeScheduleOrder
                              ? activeScheduleOrder && activeScheduleOrder.status !== 'Tillsatt'
                                ? 'ordered'
                                : resourceNeed?.status === 'Tillsatt' || activeScheduleOrder?.status === 'Tillsatt'
                                  ? 'filled'
                                  : 'normal'
                              : color;
                          const resourceNeedDisplayStatus = activeScheduleOrder?.status ?? resourceNeed?.workflowStatus ?? resourceNeed?.status;
                          const resourceNeedHandler = activeScheduleOrder?.handledBy ?? resourceNeed?.handledBy;
                          const hasScheduleResourceStatus = Boolean(resourceNeed || activeScheduleOrder);
                          const scheduleStatusLabel = noReplacementKeys.has(absenceKey) ? 'Ersätt ej' : resourceNeed
                            ? resourceNeedDisplayStatus ?? 'Öppet'
                            : activeScheduleOrder ? activeScheduleOrder.status : undefined;

                          if (hasActivityTimeline) {
                            const candidateId = internalCandidateId(emp.id);
                            const selfAvailability = !fullDayAbsence && (!shift || Boolean(substituteAvailabilityOverrides[substituteAvailabilityKey(candidateId, ds)]))
                              ? getSubAvailability(candidateId, col.date, effectiveAvailabilityOverrides, substituteAbsences)
                              : null;
                            const previousAvailability = (!getScheduleShift(emp.id, previousDate, 'alla')
                              || Boolean(substituteAvailabilityOverrides[substituteAvailabilityKey(candidateId, previousDateStr)]))
                              ? getSubAvailability(candidateId, previousDate, effectiveAvailabilityOverrides, substituteAbsences) : null;
                            const carryInAvailability = !fullDayAbsence && carriesAvailabilityToNextDay(previousAvailability) ? previousAvailability : null;
                            const assignedPass = fills.find(fill => fill.substituteId === candidateId && fill.dateStr === ds);
                            const assignedActivity = Object.values(activityFills).find(fill => fill.substituteId === candidateId && fill.dateStr === ds);
                            const bookedAssignment = assignedActivity
                              ? { start: assignedActivity.shift.start, end: assignedActivity.shift.end, name: assignedActivity.substituteName }
                              : assignedPass?.shift
                                ? { start: assignedPass.shift.start, end: assignedPass.shift.end, name: assignedPass.person.name }
                                : undefined;
                            const allActivities = shift ? getCellActivities(emp.id, col.date) : [];
                            const activities = allActivities.filter(activity =>
                              timeToMinutes(activity.end) <= timeToMinutes(activity.start)
                                || selectedActivityFilters.length === 0
                                || selectedActivityFilters.includes(activity.kind),
                            );
                            const carryInActivities = nightCarryColor
                              ? getCellActivities(emp.id, previousDate).filter(activity => timeToMinutes(activity.end) <= timeToMinutes(activity.start))
                              : [];
                            return (
                              <td
                                key={ci}
                                className={[
                                  'schema-day-cell',
                                  'schema-activity-timeline-cell',
                                  isAbsentDay || isAbsent ? 'schema-absence-cell' : '',
                                  partialAbsence ? 'schema-partial-absence-cell' : '',
                                  viewType === 'month-columns' ? 'schema-month-col-cell' : '',
                                  col.isWeekend ? 'schema-weekend-cell' : '',
                                  ds === TODAY_STR ? 'schema-today-col' : '',
                                  ctxType ? 'schema-ctx-cell' : '',
                                  selectedScheduleCellKeySet.has(`${emp.id}|${ds}`) ? 'schema-grid-cell-selected' : '',
                                  highlightedScheduleObject?.personId === emp.id && highlightedScheduleObject.dateStr === ds && !highlightedScheduleObject.activityId ? isPrimaryScheduleSelection ? 'schema-schedule-object-selected' : 'schema-schedule-object-related' : isCandidateBookingRelatedToSchedule(emp.id, ds) ? 'schema-schedule-object-related' : '',
                                ].filter(Boolean).join(' ')}
                                data-feedback-anchor={`schedule-cell:${emp.id}:${ds}`}
                                data-person-id={emp.id}
                                data-date-str={ds}
                                data-ctx-type={ctxType}
                                data-activities={JSON.stringify(allActivities)}
                                onClick={event => handleScheduleCellClick(event, emp.id, ds)}
                                aria-selected={selectedScheduleCellKeySet.has(`${emp.id}|${ds}`)}
                                onDoubleClick={shift ? () => handleOpenDetail(emp.id, emp.name, emp.role, ds, shift, color) : undefined}
                              >
                                {selfAvailability && !bookedAssignment && <DayCellBand {...availabilityInterval(selfAvailability)} tone="available" portion="start" />}
                                {carryInAvailability && !bookedAssignment && <DayCellBand {...availabilityInterval(carryInAvailability)} tone="available" portion="carry" />}
                                {partialAbsence && absenceInterval && <DayCellBand start={absenceInterval.start} end={absenceInterval.end}
                                  tone="absence" portion="start" />}
                                {nightCarryColor === 'absence' && getAbsenceInterval(emp.id, previousDateStr)
                                  && <DayCellBand start={getAbsenceInterval(emp.id, previousDateStr)!.start}
                                    end={getAbsenceInterval(emp.id, previousDateStr)!.end} tone="absence" portion="carry" />}
                                <MessageIndicator hasMessages={hasPassMessage} unread={hasUnreadPassMessage} className="schema-new-message-indicator-cell" />
                                {ctxType && <ContextKebabButton className="schema-context-kebab-cell" targetSelector=".schema-ctx-cell" label={`Fler åtgärder för ${emp.name}, ${ds}`} />}
                                <ActivityTimelineCell
                                  shift={shift}
                                  activities={activities}
                                  activityFills={activityFills}
                                  availability={selfAvailability}
                                  carryInAvailability={carryInAvailability}
                                  bookedAssignment={bookedAssignment}
                                  absenceLabel={absenceCaption}
                                  absenceInterval={absenceInterval}
                                  noReplacement={noReplacementKeys.has(absenceKey)}
                                  vacancyLabel={hasScheduleResourceStatus ? undefined : resourceNeed && !isAbsent ? 'Resursbehov' : undefined}
                                  statusLabel={scheduleStatusLabel}
                                  assignedSubstituteName={resourceNeed?.assignedSubstituteName ?? employeeFill?.person.name}
                                  resourceNeedCreatedBy={resourceNeed?.createdBy}
                                  resourceNeedSource={resourceNeed?.source}
                                  resourceNeedDisplayStatus={resourceNeedDisplayStatus}
                                  resourceNeedHandler={resourceNeedHandler}
                                  isOrdered={Boolean(activeScheduleOrder && activeScheduleOrder.status !== 'Tillsatt')}
                                  resourceStatus={hasScheduleResourceStatus}
                                  isPast={ds < TODAY_STR}
                                  hospitalMode={alwaysShowResourceNeeds} careMode={careOrganisation}
                                  selectedActivityId={highlightedScheduleObject?.personId === emp.id && highlightedScheduleObject.dateStr === ds ? highlightedScheduleObject.activityId : undefined}
                                  carryInShift={nightCarryColor ? previousShift : null}
                                  carryInActivities={carryInActivities}
                                  carryInAbsenceLabel={carryInAbsenceLabel}
                                  carryInVacancyLabel={carryInVacancyLabel}
                                  carryInIsOrdered={carryInIsOrdered}
                                  carryInAssignedSubstituteName={carryInAssignedSubstituteName}
                                  carryInIsPast={previousDateStr < TODAY_STR}
                                  onCarryInDoubleClick={previousShift && nightCarryColor ? () => handleOpenDetail(emp.id, emp.name, emp.role, toDateStr(previousDate), previousShift, nightCarryColor) : undefined}
                                  onPassDragStart={resourceNeedPrototype ? (event, targetShift) => handleSchedulePassDragStart(event, emp.id, ds, targetShift) : undefined}
                                  onPassDragOver={handleCellDragOver}
                                  onPassDrop={(event, targetShift) => handleCellDrop(event, emp.id, ds, targetShift)}
                                />
                              </td>
                            );
                          }

                          /* Month view */
                          if (viewType === 'month-columns') {
                            return (
                              <td
                                key={ci}
                                className={['schema-month-col-cell', isAbsentDay || isAbsent ? 'schema-absence-cell' : '', col.isWeekend ? 'schema-weekend-cell' : '', ds === TODAY_STR ? 'schema-today-col' : '', ctxType ? 'schema-ctx-cell' : '', nightCarryColor ? 'schema-night-carry-cell' : '', selectedScheduleCellKeySet.has(`${emp.id}|${ds}`) ? 'schema-grid-cell-selected' : '', highlightedScheduleObject?.personId === emp.id && highlightedScheduleObject.dateStr === ds && !highlightedScheduleObject.activityId ? isPrimaryScheduleSelection ? 'schema-schedule-object-selected' : 'schema-schedule-object-related' : isCandidateBookingRelatedToSchedule(emp.id, ds) ? 'schema-schedule-object-related' : ''].filter(Boolean).join(' ')}
                                data-feedback-anchor={`schedule-cell:${emp.id}:${ds}`}
                                data-person-id={emp.id}
                                data-date-str={ds}
                                data-ctx-type={ctxType}
                                onClick={event => handleScheduleCellClick(event, emp.id, ds)}
                                aria-selected={selectedScheduleCellKeySet.has(`${emp.id}|${ds}`)}
                              >
                                <MessageIndicator hasMessages={hasPassMessage} unread={hasUnreadPassMessage} className="schema-new-message-indicator-cell" />
                                {ctxType && <ContextKebabButton className="schema-context-kebab-cell" targetSelector=".schema-ctx-cell" label={`Fler åtgärder för ${emp.name}, ${ds}`} />}
                                {nightCarryColor && <NightPassCarryIn color={nightCarryColor} compact />}
                                {shift && (
                                  <div
                                    className={['schema-ctx-wrapper', ctxType ? `schema-ctx-${ctxType}` : '', subPanelOpen ? 'schema-drop-target' : ''].filter(Boolean).join(' ')}
                                    role="button"
                                    tabIndex={0}
                                    aria-label={`${emp.name}, ${ds}, pass ${shift.start} till ${shift.end}, ${noReplacementKeys.has(absenceKey) ? 'Ersätt ej' : isAbsent ? 'frånvaro' : color === 'vacant' ? 'resursbehov' : color === 'filled' ? 'tillsatt' : 'schemalagt pass'}. Visa passdetaljer.`}
                                    draggable={resourceNeedPrototype}
                                    onDragStart={event => handleSchedulePassDragStart(event, emp.id, ds, shift)}
                                    data-person-id={ctxType ? emp.id : undefined}
                                    data-date-str={ctxType  ? ds     : undefined}
                                    data-ctx-type={ctxType  ? ctxType : undefined}
                                    onDoubleClick={() => handleOpenDetail(emp.id, emp.name, emp.role, ds, shift, careOrganisation && isAbsent ? 'absence' : color)}
                                    onKeyDown={event => {
                                      if (event.key === 'Enter' || event.key === ' ') {
                                        event.preventDefault();
                                        handleOpenDetail(emp.id, emp.name, emp.role, ds, shift, careOrganisation && isAbsent ? 'absence' : color);
                                      }
                                    }}
                                    onDragOver={handleCellDragOver}
                                    onDrop={e => handleCellDrop(e, emp.id, ds, shift)}
                                  >
                                    <ShiftMonthCell shift={shift} color={careOrganisation && isAbsent ? 'normal' : cellColor} passInfo={passInfo} isAkut={akut} orderedBy={resourceNeed ? undefined : resourceOrder?.orderedBy} orderStatus={resourceNeed ? undefined : resourceOrder?.status} orderHandledBy={resourceNeed ? undefined : resourceOrder?.handledBy} resourceNeedMode={resourceNeedPrototype} resourceNeedCreatedBy={resourceNeed?.createdBy} resourceNeedSource={resourceNeed?.source} resourceNeedDisplayStatus={resourceNeedDisplayStatus} resourceNeedHandler={resourceNeedHandler} assignmentFailure={assignmentFailures[`${emp.id}|${ds}`]} overnightContinuation={alwaysShowResourceNeeds} noReplacement={noReplacementKeys.has(absenceKey)} isAbsent={isAbsent} />
                                  </div>
                                )}
                              </td>
                            );
                          }

                          /* Day / week view */
                          return (
                            <td key={ci} data-feedback-anchor={`schedule-cell:${emp.id}:${ds}`} className={[
                              'schema-day-cell',
                              col.isWeekend ? 'schema-weekend-cell' : '',
                              ds === TODAY_STR ? 'schema-today-col' : '',
                              ctxType ? 'schema-ctx-cell' : '',
                              nightCarryColor ? 'schema-night-carry-cell' : '',
                              selectedScheduleCellKeySet.has(`${emp.id}|${ds}`) ? 'schema-grid-cell-selected' : '',
                              highlightedScheduleObject?.personId === emp.id && highlightedScheduleObject.dateStr === ds && !highlightedScheduleObject.activityId ? isPrimaryScheduleSelection ? 'schema-schedule-object-selected' : 'schema-schedule-object-related' : isCandidateBookingRelatedToSchedule(emp.id, ds) ? 'schema-schedule-object-related' : '',
                            ].filter(Boolean).join(' ')}
                            data-person-id={emp.id}
                            data-date-str={ds}
                            data-ctx-type={ctxType}
                            onClick={event => handleScheduleCellClick(event, emp.id, ds)}
                            aria-selected={selectedScheduleCellKeySet.has(`${emp.id}|${ds}`)}
                            >
                              <MessageIndicator hasMessages={hasPassMessage} unread={hasUnreadPassMessage} className="schema-new-message-indicator-cell" />
                              {ctxType && <ContextKebabButton className="schema-context-kebab-cell" targetSelector=".schema-ctx-cell" label={`Fler åtgärder för ${emp.name}, ${ds}`} />}
                              {nightCarryColor && <NightPassCarryIn color={nightCarryColor} />}
                              {hasPoolDuty(employeeIndex, col.date) && <i className="schema-pool-day-dot" title="Samverkanspass" />}
                              {shift && (
                                <div
                                  className={['schema-ctx-wrapper', ctxType ? `schema-ctx-${ctxType}` : '', subPanelOpen ? 'schema-drop-target' : ''].filter(Boolean).join(' ')}
                                  role="button"
                                  tabIndex={0}
                                  aria-label={`${emp.name}, ${ds}, pass ${shift.start} till ${shift.end}, ${isAbsent ? 'frånvaro' : color === 'vacant' ? 'resursbehov' : color === 'filled' ? 'tillsatt' : 'schemalagt pass'}. Visa passdetaljer.`}
                                  draggable={resourceNeedPrototype}
                                  onDragStart={event => handleSchedulePassDragStart(event, emp.id, ds, shift)}
                                  data-person-id={ctxType ? emp.id  : undefined}
                                  data-date-str={ctxType  ? ds      : undefined}
                                  data-ctx-type={ctxType  ? ctxType : undefined}
                                  onDoubleClick={() => handleOpenDetail(emp.id, emp.name, emp.role, ds, shift, careOrganisation && isAbsent ? 'absence' : color)}
                                  onKeyDown={event => {
                                    if (event.key === 'Enter' || event.key === ' ') {
                                      event.preventDefault();
                                      handleOpenDetail(emp.id, emp.name, emp.role, ds, shift, careOrganisation && isAbsent ? 'absence' : color);
                                    }
                                  }}
                                  onDragOver={handleCellDragOver}
                                  onDrop={e => handleCellDrop(e, emp.id, ds, shift)}
                                >
                                  <ShiftDayCell shift={shift} color={cellColor} passInfo={passInfo} isAkut={akut} orderedBy={resourceNeed ? undefined : resourceOrder?.orderedBy} orderStatus={resourceNeed ? undefined : resourceOrder?.status} orderHandledBy={resourceNeed ? undefined : resourceOrder?.handledBy} resourceNeedMode={resourceNeedPrototype} resourceNeedCreatedBy={resourceNeed?.createdBy} resourceNeedSource={resourceNeed?.source} resourceNeedDisplayStatus={resourceNeedDisplayStatus} resourceNeedHandler={resourceNeedHandler} assignmentFailure={assignmentFailures[`${emp.id}|${ds}`]} overnightContinuation={alwaysShowResourceNeeds} />
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>

                      {/* Substitute / extra rows */}
                      {subRows.map(sub => (
                        <tr key={sub.key} className="schema-substitute-row">
                          <td className="schema-employee-cell schema-sub-cell">
                            <span className="schema-sub-name">{sub.name}</span>
                            <span className="schema-employee-role">{sub.role}</span>
                          </td>
                          {columns.map((col, ci) => {
                            const ds2 = toDateStr(col.date);
                            return (
                              <td key={ci} className={[
                                'schema-day-cell',
                                col.isWeekend ? 'schema-weekend-cell' : '',
                                ds2 === TODAY_STR ? 'schema-today-col' : '',
                              ].filter(Boolean).join(' ')}>
                                {ds2 === sub.dateStr && (
                                  <ShiftDayCell shift={sub.shift} color="filled" />
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </React.Fragment>
                  );
                })}
                {filteredEmployees.length === 0 && (
                  <tr>
                    <td colSpan={columns.length + 1} className="schema-empty-state">
                      Inga medarbetare matchade filtret.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {alwaysShowResourceNeeds && typeof document !== 'undefined' && createPortal(<div ref={presenceScrollRef} className="schema-presence-sticky-wrap" style={{ left: presenceBounds.left, width: presenceBounds.width }}>
            <table className="schema-presence-sticky-table" style={{ minWidth: scheduleTableMinWidth }}>
              <colgroup>
                <col style={{ width: EMPLOYEE_COLUMN_WIDTH }} />
                {columns.map((_, index) => <col key={index} style={{ width: viewColumnWidth }} />)}
              </colgroup>
              <tbody><tr>
                <th className="schema-presence-sticky-label">
                  <div className="schema-presence-sticky-label-inner">
                    <button type="button" className={`btn-primary schema-presence-candidates-btn${subPanelOpen ? ' active' : ''}`} aria-expanded={subPanelOpen} title="Visa eller dölj kandidater" onClick={handleOpenCandidatesFromSelection}>
                      <i className="fa-solid fa-users" /> Kandidater <b>{panelCandidates.length}</b>
                    </button>
                  </div>
                </th>
                {columns.map((column, index) => <td key={index} className={column.isWeekend ? 'schema-presence-weekend' : ''} aria-hidden="true" />)}
              </tr></tbody>
            </table>
          </div>, document.body)}
          </div>
          {showOrders && <ResourceOrdersList orders={visibleResourceOrders} unreadMessageEntities={unreadMessageEntities} messageEntities={messageEntities} selectedOrderId={highlightedOrderId} selectedPersonId={highlightedPersonId} relatedOrderIds={relatedOrderIds} onSelectOrder={selectResourceOrder} onSelectPerson={selectOrderPerson} onClose={() => setShowOrders(false)} onAction={handleOrderAction} onOpenDetails={setOrderDetail} onChooseSubstitute={alwaysShowResourceNeeds ? handleOpenCandidatesFromSelection : handleOpenAllSubstitutes} onOpenSubstitute={careCanStaff ? handleOpenSubstituteDetails : undefined} candidateButtonLabel={alwaysShowResourceNeeds ? 'Kandidater' : undefined} careMode={careOrganisation} />}
          {resourceNeedPrototype && (showResourceNeeds || alwaysShowResourceNeeds) && <ResourceNeedsList needs={scheduleResourceNeeds} orders={scheduleResourceOrders} unreadMessageEntities={unreadMessageEntities} messageEntities={messageEntities} orgOptions={scheduleOrgOptions} carePermissions={careOrganisation ? { assess: careCanAssess, manage: careCanManage, staff: careCanStaff } : undefined} selectedRoleId={careOrganisation ? 'admin' : selectedRoleId} selectedNeedId={highlightedNeedId} selectedOrderId={highlightedOrderId} relatedNeedIds={relatedNeedIds} relatedOrderIds={relatedOrderIds} onSelectNeed={selectResourceNeed} onSelectOrder={selectResourceOrder} onClose={alwaysShowResourceNeeds ? undefined : () => setShowResourceNeeds(false)} onOpenDetails={setResourceNeedDetail} onOpenOrder={setOrderDetail} onOpenSubstitute={careCanStaff ? handleOpenSubstituteDetails : undefined} onAction={handleResourceNeedAction} onOrderAction={handleOrderAction} onDropPass={handleResourceNeedDrop} onOrderAll={handleOrderAllResourceNeeds} onAssignAll={alwaysShowResourceNeeds || !isActivityTimelineScenario ? handleAssignAllResourceNeeds : undefined} onOpenSeries={careOrganisation ? openSeriesFromNeeds : undefined} onComment={openNeedComment} onCreateVacancy={careOrganisation ? openCreateVacancy : undefined} getActivitiesForPerson={(personId, dateStr) => getCellActivities(personId, parseDate(dateStr))} />}
          </div>

          </>}

          {careOrganisation && newVacancyUnitId && <NewCareVacancyDialog units={careAccessibleUnits} defaultUnitId={newVacancyUnitId}
            onSave={createStandaloneCareVacancy} onCancel={() => setNewVacancyUnitId(null)} canManage={careCanManage} canStaff={careCanStaff} />}

          {commentNeedIds.length > 0 && <Popup visible={true} onHiding={() => setCommentNeedIds([])}
            title={commentNeedIds.length === 1 ? 'Kommentera resursbehov' : `Kommentera ${commentNeedIds.length} resursbehov`}
            width={520} height="auto" showCloseButton={true} dragEnabled={false}
            wrapperAttr={{ 'data-feedback-dialog-type': 'comment-needs' }}>
            <div className="schema-dialog-content schema-need-comment-dialog">
              <p>Kommentaren läggs i händelseloggen för {commentNeedIds.length === 1 ? 'det valda resursbehovet' : `alla ${commentNeedIds.length} markerade resursbehov`}.</p>
              <ul>{resourceNeeds.filter(need => commentNeedIds.includes(need.id)).slice(0, 5).map(need =>
                <li key={need.id}>{need.dateStr} · {need.shift.start}–{need.shift.end} · {need.personName}</li>)}</ul>
              {commentNeedIds.length > 5 && <small>och {commentNeedIds.length - 5} till</small>}
              <label>Kommentar
                <textarea value={commentText} onChange={event => setCommentText(event.currentTarget.value)} rows={4} autoFocus placeholder="Skriv en kommentar…" />
              </label>
              <div className="schema-dialog-actions">
                <button type="button" className="btn-primary" disabled={!commentText.trim()} onClick={submitNeedComment}>Spara kommentar</button>
                <button type="button" className="btn-secondary" onClick={() => setCommentNeedIds([])}>Avbryt</button>
              </div>
            </div>
          </Popup>}

          {scheduleSelectionComment && <Popup visible={true} onHiding={() => setScheduleSelectionComment(null)}
            title={`Kommentera ${scheduleSelectionComment.cellKeys.length + scheduleSelectionComment.personIds.length} markerade`}
            width={520} height="auto" showCloseButton={true} dragEnabled={false}
            wrapperAttr={{ 'data-feedback-dialog-type': 'schedule-selection-comment' }}>
            <div className="schema-dialog-content schema-need-comment-dialog">
              <p>Kommentaren läggs i händelseloggen för alla markerade pass och medarbetare.</p>
              <ul>{[
                ...scheduleSelectionComment.cellKeys.map(key => {
                  const divider = key.lastIndexOf('|');
                  return `${employees.find(employee => employee.id === key.slice(0, divider))?.name ?? 'Medarbetare'} · ${key.slice(divider + 1)}`;
                }),
                ...scheduleSelectionComment.personIds.map(id => employees.find(employee => employee.id === id)?.name ?? 'Medarbetare'),
              ].slice(0, 5).map((label, index) => <li key={`${label}-${index}`}>{label}</li>)}</ul>
              {scheduleSelectionComment.cellKeys.length + scheduleSelectionComment.personIds.length > 5
                && <small>och {scheduleSelectionComment.cellKeys.length + scheduleSelectionComment.personIds.length - 5} till</small>}
              <label>Kommentar
                <textarea value={scheduleSelectionCommentText} onChange={event => setScheduleSelectionCommentText(event.currentTarget.value)}
                  rows={4} maxLength={2000} autoFocus placeholder="Skriv en kommentar…" />
              </label>
              <div className="schema-dialog-actions">
                <button type="button" className="btn-primary" disabled={!scheduleSelectionCommentText.trim()} onClick={submitScheduleSelectionComment}>Spara kommentar</button>
                <button type="button" className="btn-secondary" onClick={() => setScheduleSelectionComment(null)}>Avbryt</button>
              </div>
            </div>
          </Popup>}

          {careOrganisation && seriesTargets && <Popup visible={true} onHiding={() => setSeriesTargets(null)}
            title={`Hantera passserie · ${seriesTargets.length} pass`} width={650} height="auto" showCloseButton={true} dragEnabled={false}
            wrapperAttr={{ 'data-feedback-dialog-type': 'pass-series' }}>
            <div className="schema-dialog-content schema-pass-series-dialog">
              <p><strong>{CARE_UNIT_BY_ID.get(seriesTargets[0].unitId)?.name}</strong> · {seriesTargets[0].role}</p>
              <div className="schema-pass-series-items">
                {seriesTargets.map(target => <div key={`${target.personId}|${target.dateStr}`}>
                  <time>{target.dateStr}</time><span>{target.shift.start}–{target.shift.end}</span>
                  <small>{target.personName}</small>
                </div>)}
              </div>
              {seriesTargets.some(target => target.unitId !== seriesTargets[0].unitId || target.role !== seriesTargets[0].role)
                ? <p className="schema-pass-series-message">Välj pass på samma arbetsplats och med samma roll för att använda en vikarie.</p>
                : <>
                  {careCanStaff && <label className="schema-open-request-role">Vikarie som kan ta hela serien
                    <select value={seriesCandidateId} onChange={event => setSeriesCandidateId(event.currentTarget.value)}>
                      <option value="">Välj vikarie</option>
                      {seriesCandidates.map(candidate => <option key={candidate.id} value={candidate.id}>
                        {candidate.name} · {candidate.category} · {candidate.costLevel}
                      </option>)}
                    </select>
                  </label>}
                  {careCanStaff && seriesCandidates.length === 0 && <p className="schema-pass-series-message">Ingen vikarie är tillgänglig för samtliga pass med tillräcklig dygnsvila. Serien är fortfarande öppen.</p>}
                  <div className="schema-dialog-actions">
                    {careCanStaff && <button type="button" className="btn-primary" disabled={!seriesCandidateId} onClick={() => commitPassSeries('assign')}>
                      Tillsätt alla {seriesTargets.length} pass
                    </button>}
                    {(careCanAssess || careCanManage) && <button type="button" className="btn-secondary" onClick={() => commitPassSeries('request')}>Skicka serien till central bemanning</button>}
                    <button type="button" className="btn-secondary" onClick={() => setSeriesTargets(null)}>Avbryt</button>
                  </div>
                </>}
            </div>
          </Popup>}

          {/* Context menu — the first action changes with the selected pass. */}
          {scheduleSelectionMenu && createPortal(<div className="schema-selection-context-menu" role="menu"
            aria-label="Åtgärder för markeringen" style={{ left: scheduleSelectionMenu.x, top: scheduleSelectionMenu.y }}
            onContextMenu={event => event.preventDefault()} onKeyDown={event => {
              if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
              event.preventDefault();
              const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
              const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
              buttons[(current + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
            }}>
            <div className="schema-selection-context-heading"><strong>{selectionMenuCount} markerade</strong>
              <small>{[
                selectionMenuCells.length ? `${selectionMenuCells.length} ${selectionMenuCells.length === 1 ? 'cell' : 'celler'}` : '',
                scheduleSelectionMenu.personIds.length ? `${scheduleSelectionMenu.personIds.length} medarbetare` : '',
              ].filter(Boolean).join(' · ')}</small></div>
            <button type="button" role="menuitem" disabled={!selectionMenuCanComment}
              title={selectionMenuCanComment ? 'Kommentera hela markeringen' : 'Kommentarer kräver pass eller medarbetare i hela markeringen.'}
              onClick={() => handleSelectionMenuAction('comment')}><i className="fa-solid fa-comment" />Kommentera hela markeringen</button>
            {selectionMenuCells.length > 0 && <>
              <div className="schema-selection-context-section">Pass och resursbehov</div>
              <button type="button" role="menuitem" disabled={!selectionMenuCanCreateVacancies}
                title={selectionMenuCanCreateVacancies ? 'Skapa resursbehov för markerade pass' : 'Välj framtida pass utan befintligt resursbehov eller beställning, och inga medarbetarnamn.'}
                onClick={() => handleSelectionMenuAction('create-vacancies')}><i className="fa-solid fa-plus" />Skapa resursbehov ({selectionMenuCells.length})</button>
              <button type="button" role="menuitem" disabled={!selectionMenuCanHandleSeries}
                title={selectionMenuCanHandleSeries ? 'Hantera alla markerade pass tillsammans' : 'Välj öppna vakanta pass på samma enhet och med samma roll, utan medarbetarnamn.'}
                onClick={() => handleSelectionMenuAction('series')}><i className="fa-solid fa-layer-group" />Hantera passserie</button>
              <button type="button" role="menuitem" disabled={!selectionMenuCanOrder}
                title={selectionMenuCanOrder ? 'Beställ bemanning för alla markerade resursbehov' : 'Välj öppna resursbehov utan beställning och utan medarbetarnamn.'}
                onClick={() => handleSelectionMenuAction('order')}><i className="fa-solid fa-people-arrows-left-right" />Beställ {selectionMenuCells.length} resursbehov</button>
            </>}
            <div className="schema-selection-context-section" />
            <button type="button" role="menuitem" onClick={() => handleSelectionMenuAction('clear')}><i className="fa-solid fa-xmark" />Rensa markering</button>
          </div>, document.body)}
          <ContextMenu
            target=".schema-ctx-cell"
            showEvent="contextmenu"
            dataSource={contextActions}
            itemRender={renderSchemaContextMenuItem}
            onItemClick={handleContextAction}
          />
          <ContextMenu
            target=".schema-org-label-cell"
            showEvent="contextmenu"
            dataSource={[
              { id: 'open' as OrganisationActionId, text: 'Öppna (fäll ut)', icon: 'chevron-down' },
              { id: 'close' as OrganisationActionId, text: 'Stäng (fäll ihop)', icon: 'chevron-right' },
              ...(!hideMinimumStaffing && organisationMenu?.kind === 'team'
                ? [{ id: 'settings' as OrganisationActionId, text: 'Inställningar', icon: 'gear', beginGroup: true }]
                : []),
            ]}
            onItemClick={event => {
              const action = event.itemData?.id as OrganisationActionId | undefined;
              if (!organisationMenu || !action) return;
              if (action === 'settings') openOrganisationSettings(organisationMenu);
              else {
                setCollapsedGroups(current => action === 'close'
                  ? current.includes(organisationMenu.id) ? current : [...current, organisationMenu.id]
                  : current.filter(id => id !== organisationMenu.id));
                setOrganisationMenu(null);
              }
            }}
          />
          <ContextMenu
            target=".schema-person-context-cell"
            showEvent="contextmenu"
            dataSource={[
              { id: 'show-person', text: 'Visa persondetaljer', icon: 'id-card' },
              { id: 'report-sick', text: 'Sjukanmäl', icon: 'calendar-xmark', beginGroup: true },
            ]}
            onItemClick={handlePersonContextAction}
          />

          <Popup
            visible={Boolean(absenceDialogState)}
            wrapperAttr={{ 'data-feedback-dialog-type': 'create-absence' }}
            onHiding={() => setAbsenceDialogState(null)}
            title="Skapa frånvaro"
            width={460}
            height={550}
            showCloseButton={true}
            dragEnabled={false}
            contentRender={() => absenceDialogState ? (
              <div className="schema-absence-dialog">
                <p className="schema-absence-dialog-context">
                  <strong>{absenceDialogState.personName}</strong>
                  <span>{absenceDialogState.dateStr} · {absenceDialogState.shift.start}–{absenceDialogState.shift.end}</span>
                </p>
                <div className="schema-absence-date-grid">
                  <label>
                    Från datum
                    <input type="date" value={absenceDialogState.startDate} readOnly />
                  </label>
                  <label>
                    Till datum
                    <input
                      type="date"
                      min={absenceDialogState.startDate}
                      value={absenceDialogState.endDate}
                      onChange={event => setAbsenceDialogState(current => current ? { ...current, endDate: event.currentTarget.value } : current)}
                    />
                  </label>
                </div>
                <div className="schema-absence-date-grid">
                  <label>Från klockan
                    <input type="time" value={absenceDialogState.startTime}
                      disabled={absenceDialogState.endDate !== absenceDialogState.startDate}
                      onChange={event => setAbsenceDialogState(current => current ? { ...current, startTime: event.currentTarget.value } : current)} />
                  </label>
                  <label>Till klockan
                    <input type="time" value={absenceDialogState.endTime}
                      disabled={absenceDialogState.endDate !== absenceDialogState.startDate}
                      onChange={event => setAbsenceDialogState(current => current ? { ...current, endTime: event.currentTarget.value } : current)} />
                  </label>
                </div>
                <small className="schema-absence-time-hint">{absenceDialogState.endDate === absenceDialogState.startDate
                  ? 'Välj hela passet eller en del av det.' : 'Frånvaro över flera dagar gäller hela passen.'}</small>
                <fieldset className="schema-absence-reasons">
                  <legend>Orsak</legend>
                  {(['Sjuk', 'VAB', 'Tjänstledig', 'Semester'] as AbsenceReason[]).map(reason => (
                    <label key={reason}>
                      <input
                        type="radio"
                        name="absence-reason"
                        value={reason}
                        checked={absenceDialogState.reason === reason}
                        onChange={() => setAbsenceDialogState(current => current ? { ...current, reason } : current)}
                      />
                      <span>{reason}</span>
                    </label>
                  ))}
                </fieldset>
                <div className="schema-absence-dialog-actions">
                  <button className="btn-secondary" onClick={() => setAbsenceDialogState(null)}>Avbryt</button>
                  <button className="btn-primary" disabled={absenceDialogState.endDate < absenceDialogState.startDate
                    || (absenceDialogState.endDate === absenceDialogState.startDate && !isValidAbsenceInterval(absenceDialogState.shift,
                      { start: absenceDialogState.startTime, end: absenceDialogState.endTime }))} onClick={handleCreateAbsence}>Skapa frånvaro</button>
                </div>
              </div>
            ) : null}
          />

          {!hideMinimumStaffing && (
          <Popup
            visible={Boolean(organisationSettings)}
            wrapperAttr={{ 'data-feedback-dialog-type': 'organisation-settings' }}
            onHiding={() => setOrganisationSettings(null)}
            title={organisationSettings ? `Inställningar – ${organisationSettings.label}` : 'Inställningar'}
            width={460}
            height={390}
            showCloseButton={true}
            dragEnabled={false}
            contentRender={() => organisationSettings ? (
              <div className="schema-org-settings">
                <p>Ställ in minsta bemanning för teamets ordinarie medlemmar. Vikarier och extrapersonal räknas inte in.</p>
                {passTypesForTeam(organisationSettings).length > 0 ? (
                  <div className="schema-org-settings-field">
                    <label htmlFor="schema-minimum-pass-type">Passtyp</label>
                    <SelectBox
                      id="schema-minimum-pass-type"
                      dataSource={passTypesForTeam(organisationSettings)}
                      displayExpr="label"
                      valueExpr="id"
                      value={minimumPassType}
                      onValueChanged={event => {
                        const nextPassType = event.value as string;
                        setMinimumPassType(nextPassType);
                        setMinimumDraft(minimumFor(organisationSettings, nextPassType));
                      }}
                      stylingMode="outlined"
                      width="100%"
                    />
                  </div>
                ) : (
                  <div className="schema-org-settings-field"><label>Passtyp</label><div className="schema-org-no-pass-types">Ingen passtyp definierad</div></div>
                )}
                <div className="schema-org-settings-value"><strong>{minimumDraft}</strong> av {organisationSettings.personIds.length} ordinarie medarbetare</div>
                <input
                  type="range"
                  min={0}
                  max={organisationSettings.personIds.length}
                  value={minimumDraft}
                  onChange={event => setMinimumDraft(Number(event.currentTarget.value))}
                  aria-label="Minimivärde för antal medarbetare"
                />
                <div className="schema-org-range-labels"><span>0</span><span>{organisationSettings.personIds.length}</span></div>
                <div className="schema-org-settings-actions">
                  <button className="btn-primary" onClick={() => {
                    setMinimumValues(current => ({ ...current, [minimumKey(organisationSettings, minimumPassType)]: minimumDraft }));
                    setOrganisationSettings(null);
                  }}>Spara</button>
                  <button className="btn-secondary" onClick={() => setOrganisationSettings(null)}>Avbryt</button>
                </div>
              </div>
            ) : null}
          />
          )}
        </div>

        {/* Substitute panel — context mode (right-click) and browse-all mode ("Visa vikarier") */}
        <div className={alwaysShowResourceNeeds ? 'schema-page-hospital' : undefined}>
        <SubstitutePanel
          isOpen={subPanelOpen}
          browseAll={subPanelBrowseAll}
          state={subPanelState}
          candidates={panelCandidates}
          unreadMessageEntities={unreadMessageEntities}
          singleAssignment={isActivityTimelineScenario && !alwaysShowResourceNeeds}
          preschoolMode={alwaysShowResourceNeeds}
          careMode={careOrganisation}
          targetUnitId={candidatePanelTargetUnitId}
          targetCompetencies={candidateTargetCompetencies}
          bookingsByCandidate={candidateBookings}
          highlightedCandidateId={highlightedCandidateId}
          highlightedCandidateBooking={highlightedCandidateBooking}
          relatedCandidateIds={relatedCandidateIds}
          relatedCandidateBookingKeys={relatedCandidateBookingKeys}
          onSelectCandidate={selectCandidate}
          onSelectCandidateBooking={selectCandidateBooking}
          columns={columns}
          viewType={viewType}
          viewColumnWidth={viewColumnWidth}
          onClose={handleCloseSubPanel}
          onSendRequest={handleSendRequest}
          onDirectAssign={handleDirectAssignFromPanel}
          onOpenDetails={handleOpenSubstituteDetails}
          onSetAvailability={handleSetSubstituteAvailability}
          onRestoreAvailability={handleRestoreSubstituteAvailability}
          onReportSick={handleReportSubstituteSick}
          onClearSickness={handleClearSubstituteSickness}
          availabilityOverrides={effectiveAvailabilityOverrides}
          absences={substituteAbsences}
          onDragStart={handleDragStartSub}
          onDragStartAvailability={handleDragStartAvailability}
          scrollRef={subScrollRef}
          tableWidth={subTableLayout.width}
          tableInset={subTableLayout.inset}
          panelLeft={alwaysShowResourceNeeds ? presenceBounds.left : undefined}
          panelWidth={alwaysShowResourceNeeds ? presenceBounds.width : undefined}
        />
        </div>

        {/* Confirm dialog */}
        <ConfirmAssignDialog
          state={confirmState}
          onConfirm={handleConfirm}
          onCancel={handleCancelConfirm}
        />

        <OpenRequestDialog
          state={openRequestState}
          onConfirm={handleConfirmOpenRequest}
          onCancel={() => setOpenRequestState(null)}
          roleOptions={alwaysShowResourceNeeds ? [...new Set<string>(panelCandidates.map(candidate => candidate.role))].map(role => ({ id: role, label: role })) : undefined}
          unitOptions={alwaysShowResourceNeeds
            ? careOrganisation ? careAccessibleUnits.map(unit => ({ id: unit.id, label: unit.name })) : HOSPITAL_ORGANISATION.departments.map(department => ({ id: department.id, label: department.label }))
            : undefined}
        />

        <ResourceOrderDialog
          state={careOrganisation ? null : resourceOrderDialogState}
          onConfirm={handleConfirmResourceOrder}
          onCancel={handleCancelResourceOrder}
          careMode={careOrganisation}
        />

        <CaseActivityModal
          isOpen={Boolean(staffingCaseItem)}
          feedbackType={careOrganisation ? 'care-staffing-detail' : orderDetail ? 'order-detail' : 'resource-need-detail'}
          onClose={() => { setOrderDetail(null); setResourceNeedDetail(null); setStaffingCaseDetailsDirty(false); handleCancelResourceOrder(); }}
          contextKey={staffingCaseItem?.id}
          icon={staffingCaseOrder || resourceOrderDialogState ? 'fa-cart-shopping' : 'fa-user-clock'}
          kicker={staffingCaseOrder || resourceOrderDialogState ? 'Beställning' : 'Resursbehov'}
          title={staffingCaseItem ? careOrganisation ? careWorkplace(staffingCaseItem.personId, staffingCaseItem.unitId) : staffingCaseItem.personName : 'Bemanningsärende'}
          description={staffingCaseItem ? `${staffingCaseItem.role} · ${fmtDay(parseDate(staffingCaseItem.dateStr))} · ${staffingCaseItem.shift.start}–${staffingCaseItem.shift.end}` : ''}
          status={staffingCaseItem ? staffingCaseNeed?.assignmentNeedsReview || staffingCaseOrder?.assignmentNeedsReview
            ? { label: 'Tillsättning behöver bekräftas', tone: 'warning' }
            : staffingCaseOrder
              ? { label: staffingCaseOrder.status, tone: staffingCaseOrder.status === 'Tillsatt' ? 'positive' : staffingCaseOrder.status === 'Avbruten' ? 'negative' : 'warning' }
              : { label: staffingCaseNeed?.workflowStatus ?? staffingCaseNeed?.status ?? 'Öppet', tone: staffingCaseNeed?.status === 'Tillsatt' ? 'positive' : staffingCaseNeed?.status === 'Öppet' ? 'warning' : 'neutral' }
            : undefined}
          activities={staffingCaseActivities}
          includeDefaultActivities={false}
          details={staffingCaseItem ? careOrganisation
            ? <CareStaffingCaseCard need={staffingCaseNeed ?? careDraftNeed} order={staffingCaseOrder} candidates={panelCandidates}
                units={careAccessibleUnits} canEdit={(careCanAssess || careCanManage || careCanStaff) && careAccessibleUnitIds.has(careItemUnitId(staffingCaseItem) ?? '')}
                onSaveDetails={value => {
                  if (careDraftNeed) setResourceOrderDialogState(current => current ? { ...current, unitId: value.unitId,
                    role: value.role, dateStr: value.dateStr, shift: value.shift,
                    activities: value.activities.map((activity, index) => ({ ...activity,
                      id: `care-order-draft-activity-${index}`, employeeId: current.personId, dateStr: value.dateStr })) } : current);
                  else handleSaveCareStaffingDetails(staffingCaseNeed?.id ?? staffingCaseOrder!.id, !staffingCaseNeed, value);
                  setStaffingCaseDetailsDirty(false);
                }}
                onDirtyChange={setStaffingCaseDetailsDirty}
                onConfirmAssignment={careCanStaff ? () => handleConfirmCareAssignment(staffingCaseNeed?.id ?? staffingCaseOrder!.id, !staffingCaseNeed) : undefined}
                onOpenSubstitute={careCanStaff ? handleOpenSubstituteDetails : undefined}
                onOpenAbsentPerson={personId => { setOrderDetail(null); setResourceNeedDetail(null); setStaffingCaseDetailsDirty(false); setPersonDetailId(personId); }}
                fallbackActivities={getCellActivities(staffingCaseItem.personId, parseDate(staffingCaseItem.dateStr))}
                orderDraft={resourceOrderDialogState} onOrderDraftMessageChange={message => setResourceOrderDialogState(current => current ? { ...current, message } : current)}
                seriesMembers={staffingCaseSeriesMembers} onSelectSeriesMember={need => {
                  setOrderDetail(null);
                  setResourceNeedDetail(need);
                  if (resourceOrderDialogState) {
                    setResourceNeedOrderTargetId(need.id);
                    setResourceOrderDialogState(current => current ? { ...current, personId: need.personId,
                      personName: need.personName, role: need.role, dateStr: need.dateStr, shift: need.shift,
                      unitId: need.unitId, activities: need.activities } : current);
                  }
                }} />
            : staffingCaseOrder
              ? <OrderDetailCard order={staffingCaseOrder} candidates={panelCandidates} onSaveTime={handleUpdateOrderTime} onOpenSubstitute={careCanStaff ? handleOpenSubstituteDetails : undefined} />
              : staffingCaseNeed ? <ResourceNeedDetailCard need={staffingCaseNeed} onOpenSubstitute={careCanStaff ? handleOpenSubstituteDetails : undefined} /> : null
            : null}
          actions={staffingCaseItem && <div className="case-activity-action-buttons">
            {careOrganisation && staffingCaseSeriesMembers.length > 1 && !resourceOrderDialogState && (careCanAssess || careCanManage) && staffingCaseNeed
              && <button type="button" className="btn-secondary" onClick={() => handleResourceNeedAction(staffingCaseNeed.id,
                { id: 'split-series', text: 'Dela upp serien', icon: 'object-ungroup' })}><i className="fa-solid fa-object-ungroup" /> Dela upp serien</button>}
            {careOrganisation && resourceOrderDialogState ? <>
              <button type="button" className="btn-secondary" onClick={handleCancelResourceOrder}>Avbryt beställning</button>
              <button type="button" className="btn-primary" disabled={staffingCaseDetailsDirty} onClick={() => handleConfirmResourceOrder(
                staffingCaseNeed?.shift ?? resourceOrderDialogState.shift, resourceOrderDialogState.message ?? '')}>
                <i className="fa-solid fa-cart-shopping" /> Beställ{staffingCaseSeriesMembers.length > 1 ? ` ${staffingCaseSeriesMembers.length} pass` : ''}
              </button>
            </> : staffingCaseOrder ? careCanStaff && <>
              {getKanbanOrderActions(staffingCaseOrder).map(action => <button key={`${action.id}${action.substituteId ?? ''}`} type="button" className={action.id === 'choose-substitute' ? 'btn-primary' : 'btn-secondary'} disabled={staffingCaseDetailsDirty} onClick={() => {
                if (action.id === 'register-responses') handleRegisterOrderResponses(staffingCaseOrder.id);
                else if (action.id === 'choose-substitute') handleOpenOrderSubstitutePanel(staffingCaseOrder);
                else if (action.id === 'take-back') handleTakeBackOrder(staffingCaseOrder.id);
                else handleOrderAction(staffingCaseOrder.id, action);
              }}><i className={`fa-solid fa-${action.icon}`} /> {action.text}</button>)}
              {staffingCaseOrder.status !== 'Besvarad' && staffingCaseOrder.status !== 'Tillsatt' && staffingCaseOrder.status !== 'Avbruten' && <button type="button" className="btn-primary" disabled={staffingCaseDetailsDirty} onClick={() => handleOpenOrderSubstitutePanel(staffingCaseOrder)}><i className="fa-solid fa-user-plus" /> Välj vikarie</button>}
            </> : staffingCaseNeed && <>
              {resourceNeedPrototype && careCanManage && staffingCaseNeed.status !== 'Tillsatt' && staffingCaseNeed.handledBy !== 'Maja Andersson' && <button type="button" className="btn-secondary" disabled={staffingCaseDetailsDirty} onClick={() => handleTakeBackNeed(staffingCaseNeed.id)}><i className="fa-solid fa-arrow-rotate-left" /> Ta tillbaka kontrollen</button>}
              {filterCareNeedActions(getResourceNeedActions(staffingCaseNeed), careOrganisation ? { assess: careCanAssess, manage: careCanManage, staff: careCanStaff } : undefined).filter(action => action.id !== 'open' && action.id !== 'split-series').map(action => (
                <button key={action.id} type="button" className={action.id === 'assign' ? 'btn-primary' : 'btn-secondary'} disabled={staffingCaseDetailsDirty} onClick={() => handleResourceNeedAction(staffingCaseNeed.id, action)}>
                  <i className={`fa-solid fa-${action.icon}`} /> {action.text}
                </button>
              ))}
            </>}
          </div>}
          onSelectCandidates={staffingCaseOrder && careCanStaff ? handleSelectOrderCandidates : undefined}
          onPostMessage={staffingCaseNeed ? activity => addResourceNeedActivity(staffingCaseNeed.id, activity)
            : staffingCaseOrder ? activity => addOrderActivity(staffingCaseOrder.id, activity)
              : careDraftNeed ? activity => setCareOrderDraftMessages(current => [...current, { ...activity, id: Date.now() }]) : undefined}
        />

        <CaseActivityModal
          isOpen={Boolean(detailState)}
          feedbackType="pass-detail"
          onClose={handleCloseDetail}
          contextKey={passDetailKey}
          icon="fa-calendar-day"
          kicker="Pass"
          title={detailState?.empName ?? 'Pass'}
          description={detailState ? `${fmtDay(parseDate(detailState.dateStr))} · ${detailState.shift.start}–${detailState.shift.end} · ${detailState.empRole}` : ''}
          status={passDetailStatusLabel ? { label: passDetailStatusLabel, tone: passDetailStatusTone } : undefined}
          headerContent={passDetailTimeline}
          activities={passDetailActivities}
          includeDefaultActivities={false}
          details={detailState ? (
            <PassDetailCard
              state={detailState}
              onSaveTime={handleUpdatePassTime}
              resourceNeed={passDetailResourceNeed}
              resourceNeedOrder={passDetailResourceNeedOrder}
              assignedPerson={passDetailAssignedPerson}
              assignmentFailure={passDetailAssignmentFailure}
              onOpenSubstitute={substituteId => handleOpenSubstituteDetails(substituteId, detailState.dateStr)}
              organisation={selectedOrganisation}
              careStaffing={careOrganisation ? {
                unitId: employees.find(employee => employee.id === detailState.empId)?.unitId ?? CARE_STAFF_POSITION.get(detailState.empId)?.unitId ?? '',
                role: detailState.empRole, dateStr: detailState.dateStr, shift: detailState.shift,
                activities: (passDetailSchedule?.activities ?? getCellActivities(detailState.empId, parseDate(detailState.dateStr)))
                  .map(({ kind, label, start, end }) => ({ kind, label, start, end })),
              } : undefined}
            />
          ) : null}
          actions={detailState && detailState.color !== 'past' && <div className="case-activity-action-buttons">
            {passDetailContextActions.map(action => <button
              key={action.id}
              type="button"
              className={action.id === 'primary' || action.id === 'make-vacancy' ? 'btn-primary' : 'btn-secondary'}
              disabled={action.disabled}
              title={action.title}
              onClick={() => handlePassDetailContextAction(action)}
            ><i className={`fa-solid fa-${action.icon}`} /> {action.text}</button>)}
            {!passDetailNoReplacement && !passDetailAssignedFill && !passDetailRemainingPass?.assignedSubstituteId && (passDetailSchedule?.activities.length ?? 0) > 1 && passDetailSchedule?.activities.filter(activity => !activityFills[activity.id]).map(activity => {
              const action = getActivityReplacementAction(activity, careOrganisation ? 'care' : alwaysShowResourceNeeds ? 'hospital' : 'preschool');
              return <button
                key={activity.id}
                type="button"
                className="btn-secondary"
                title={action.title}
                aria-label={action.title}
                onClick={() => handleOpenScheduleActivityPanel(
                  detailState.empId,
                  detailState.dateStr,
                  activity,
                  passDetailRemainingPass ? 'Resursbehov' : detailState.empName,
                  passDetailRemainingPass?.unit ?? employees.find(employee => employee.id === detailState.empId)?.department ?? detailState.empRole,
                )}
              >
                <i className={`fa-solid fa-${action.icon}`} /> {action.text}
              </button>;
            })}
          </div>}
          onPostMessage={detailState ? activity => addPassActivity(passDetailKey, activity) : undefined}
        />

        <CaseActivityModal
          isOpen={Boolean(personDetailEmployee)}
          feedbackType="employee-detail"
          onClose={() => setPersonDetailId(null)}
          contextKey={personDetailEmployee?.id}
          icon="fa-id-card"
          kicker="Medarbetare"
          title={personDetailEmployee?.name ?? 'Medarbetare'}
          description={personDetailEmployee ? `${personDetailEmployee.role} · ${personDetailEmployee.department}` : ''}
          headerContent={personDetailSchedule}
          activities={personDetailActivities}
          includeDefaultActivities={false}
          details={personDetailEmployee ? (
            <PersonDetailCard
              employee={personDetailEmployee}
              competencies={getEmployeeCompetencies(personDetailEmployee.role)}
            />
          ) : null}
          actions={personDetailEmployee && <div className="case-activity-action-buttons">
            <button type="button" className="btn-primary" disabled={!personDetailDate} title={personDetailDate ? `Sjukanmäl ${fmtDay(parseDate(personDetailDate))}` : 'Välj ett pass i schemaraden'} onClick={() => personDetailDate && handlePersonReportSick(personDetailDate)}><i className="fa-solid fa-calendar-xmark" /> Sjukanmäl</button>
            <button type="button" className="btn-secondary" onClick={handleShowPersonInSchedule}><i className="fa-solid fa-calendar-days" /> Visa i schema</button>
          </div>}
          onPostMessage={personDetailEmployee ? activity => addPersonActivity(personDetailEmployee.id, activity) : undefined}
        />

        <CaseActivityModal
          isOpen={Boolean(substituteDetail && substituteDetailState)}
          feedbackType="candidate-detail"
          onClose={handleCloseSubstituteDetails}
          contextKey={substituteDetail ? `${substituteDetail.id}|${substituteDetailState?.dateStr ?? ''}` : undefined}
          icon="fa-user-nurse"
          kicker={alwaysShowResourceNeeds ? 'Kandidat' : 'Vikarie'}
          title={substituteDetail?.name ?? (alwaysShowResourceNeeds ? 'Kandidat' : 'Vikarie')}
          description={substituteDetail ? `${substituteDetail.role} · ${substituteDetail.category} · ${substituteDetail.costLevel}` : ''}
          status={substituteDetailStatusLabel ? { label: substituteDetailStatusLabel, tone: substituteDetailStatusTone } : undefined}
          activities={substituteDetailActivities}
          includeDefaultActivities={false}
          details={substituteDetail && substituteDetailState ? (
            <SubstituteDetailCard
              substitute={substituteDetail}
              details={substituteDetailInfo}
              preschoolMode={alwaysShowResourceNeeds}
              dateStr={substituteDetailState.dateStr}
              dateOptions={substituteDetailDates}
              availability={substituteDetailAvailability}
              booking={substituteDetailBooking}
              absenceReason={substituteDetailAbsence}
              compensationPreference={compensationPreferences[substituteDetail.id] ?? defaultCompensationPreference(substituteDetail)}
              onSelectDate={dateStr => setSubstituteDetailState(current => current ? { ...current, dateStr } : current)}
              onSaveAvailability={availability => handleSetSubstituteAvailability(substituteDetail.id, substituteDetailState.dateStr, availability)}
              onChangeCompensationPreference={value => {
                setCompensationPreferences(current => ({ ...current, [substituteDetail.id]: value }));
                addSubstituteActivity(substituteDetail.id, { type: 'status', author: selectedCarePersona.name,
                  initials: initialsFromName(selectedCarePersona.name), time: 'Just nu', text: 'Önskad ersättning ändrades',
                  detail: value === 'tid' ? 'Tid' : 'Pengar' });
              }}
            />
          ) : null}
          actions={substituteDetail && substituteDetailState && <div className="case-activity-action-buttons">
            {alwaysShowResourceNeeds && returnToSubstitutePanel && subPanelState && substituteDetailState.directAssignmentAllowed !== undefined && <button
              type="button"
              className="btn-primary"
              disabled={!substituteDetailState.directAssignmentAllowed}
              title={substituteDetailState.directAssignmentAllowed ? 'Tillsätt kandidaten direkt' : 'Kandidaten har en spärr i matchningen'}
              onClick={() => {
                setSubstituteDetailState(null);
                setReturnToSubstitutePanel(false);
                handleDirectAssignFromPanel([substituteDetail.id]);
              }}
            ><i className="fa-solid fa-robot" /> Tillsätt direkt</button>}
            <button type="button" className="btn-primary" disabled={returnToSubstitutePanel && substituteDetailState.directAssignmentAllowed === false} title={returnToSubstitutePanel && substituteDetailState.directAssignmentAllowed === false ? 'Kandidaten har en spärr i matchningen' : undefined} onClick={() => handleSendSubstituteRequest(substituteDetail.id)}><i className="fa-solid fa-paper-plane" /> Skicka förfrågan</button>
            {substituteDetailState.dateStr >= TODAY_STR && !substituteDetailBooking && !substituteDetailAbsence && substituteDetailAvailability && <button type="button" className="btn-secondary" onClick={() => handleSetSubstituteAvailability(substituteDetail.id, substituteDetailState.dateStr, null)}><i className="fa-solid fa-ban" /> Markera ej tillgänglig</button>}
            {substituteDetailState.dateStr >= TODAY_STR && !substituteDetailBooking && !substituteDetailAbsence && Object.prototype.hasOwnProperty.call(substituteAvailabilityOverrides, substituteDetailKey) && <button type="button" className="btn-secondary" onClick={() => handleRestoreSubstituteAvailability(substituteDetail.id, substituteDetailState.dateStr)}><i className="fa-solid fa-rotate-left" /> Återställ tillgänglighet</button>}
            {substituteDetailState.dateStr >= TODAY_STR && (substituteDetailAbsence
              ? <button type="button" className="btn-secondary" onClick={() => handleClearSubstituteSickness(substituteDetail.id, substituteDetailState.dateStr)}><i className="fa-solid fa-calendar-check" /> Ta bort sjukanmälan</button>
              : <button type="button" className="btn-secondary" onClick={() => handleReportSubstituteSick(substituteDetail.id, substituteDetailState.dateStr)}><i className="fa-solid fa-calendar-xmark" /> Sjukanmäl</button>)}
          </div>}
          onPostMessage={substituteDetail ? activity => addSubstituteActivity(substituteDetail.id, activity) : undefined}
        />

      </div>
    </PageLayout>
  );
};
