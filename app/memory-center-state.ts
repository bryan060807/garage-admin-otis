import type {
  MemoryProposalDetail,
  MemoryProposalMutation,
  MemoryProposalSummary,
} from "./memory-proposals.ts";

export const OPERATION_NOTICE_MS = 8_000;

export const MEMORY_CENTER_TABS = [
  {
    id: "pending",
    label: "Pending",
    enabled: true,
    note: "Current review queue",
  },
  {
    id: "applied",
    label: "Applied",
    enabled: false,
    note: "Durable history coming next",
  },
  {
    id: "neutralized",
    label: "Neutralized",
    enabled: false,
    note: "Durable history coming next",
  },
] as const;

export type LoadState = "loading" | "ready" | "degraded" | "error";
export type DetailState = "idle" | "loading" | "ready" | "error";
export type MutationKind = "apply" | "neutralize";

export type SessionOperation = MemoryProposalMutation & {
  completedAt: string;
};

export type ActivityNotice =
  | { kind: "success"; operation: SessionOperation }
  | { kind: "error"; message: string };

export type MemoryCenterState = {
  items: MemoryProposalSummary[];
  loadState: LoadState;
  listMessage: string;
  selectedName: string | null;
  detail: MemoryProposalDetail | null;
  detailState: DetailState;
  detailMessage: string;
  detailRequestId: number;
  applyConfirmation: string;
  neutralizeConfirmation: string;
  mutation: MutationKind | null;
  notice: ActivityNotice | null;
  lastOperation: SessionOperation | null;
  sessionApplied: number;
  sessionNeutralized: number;
};

export const initialMemoryCenterState: MemoryCenterState = {
  items: [],
  loadState: "loading",
  listMessage: "",
  selectedName: null,
  detail: null,
  detailState: "idle",
  detailMessage: "",
  detailRequestId: 0,
  applyConfirmation: "",
  neutralizeConfirmation: "",
  mutation: null,
  notice: null,
  lastOperation: null,
  sessionApplied: 0,
  sessionNeutralized: 0,
};

export type MemoryCenterAction =
  | { type: "refreshStarted"; requestId: number }
  | { type: "listLoaded"; items: MemoryProposalSummary[]; degraded: boolean; message: string }
  | { type: "listFailed"; message: string }
  | { type: "selectionStarted"; name: string; requestId: number }
  | { type: "detailLoaded"; detail: MemoryProposalDetail; requestId: number }
  | { type: "detailFailed"; message: string; requestId: number }
  | { type: "setApplyConfirmation"; value: string }
  | { type: "setNeutralizeConfirmation"; value: string }
  | { type: "mutationStarted"; kind: MutationKind }
  | { type: "mutationSucceeded"; operation: SessionOperation }
  | { type: "mutationFailed"; message: string }
  | { type: "mutationEnded" }
  | { type: "dismissNotice" };

function clearedSelection(state: MemoryCenterState) {
  return {
    ...state,
    selectedName: null,
    detail: null,
    detailState: "idle" as const,
    detailMessage: "",
    applyConfirmation: "",
    neutralizeConfirmation: "",
  };
}

export function memoryCenterReducer(
  state: MemoryCenterState,
  action: MemoryCenterAction,
): MemoryCenterState {
  switch (action.type) {
    case "refreshStarted":
      return {
        ...clearedSelection(state),
        items: [],
        loadState: "loading",
        listMessage: "",
        detailRequestId: action.requestId,
      };
    case "listLoaded":
      return {
        ...state,
        items: action.items,
        loadState: action.degraded ? "degraded" : "ready",
        listMessage: action.message,
      };
    case "listFailed":
      return {
        ...clearedSelection(state),
        items: [],
        loadState: "error",
        listMessage: action.message,
      };
    case "selectionStarted":
      return {
        ...state,
        selectedName: action.name,
        detail: null,
        detailState: "loading",
        detailMessage: "",
        detailRequestId: action.requestId,
        applyConfirmation: "",
        neutralizeConfirmation: "",
      };
    case "detailLoaded":
      if (
        action.requestId !== state.detailRequestId ||
        action.detail.name !== state.selectedName
      ) return state;
      return {
        ...state,
        detail: action.detail,
        detailState: "ready",
        detailMessage: "",
      };
    case "detailFailed":
      if (action.requestId !== state.detailRequestId) return state;
      return {
        ...clearedSelection(state),
        detailState: "error",
        detailMessage: action.message,
      };
    case "setApplyConfirmation":
      return { ...state, applyConfirmation: action.value };
    case "setNeutralizeConfirmation":
      return { ...state, neutralizeConfirmation: action.value };
    case "mutationStarted":
      return { ...state, mutation: action.kind, notice: null };
    case "mutationSucceeded":
      return {
        ...clearedSelection(state),
        notice: { kind: "success", operation: action.operation },
        lastOperation: action.operation,
        sessionApplied: state.sessionApplied + (action.operation.status === "applied" ? 1 : 0),
        sessionNeutralized:
          state.sessionNeutralized + (action.operation.status === "neutralized" ? 1 : 0),
      };
    case "mutationFailed":
      return {
        ...clearedSelection(state),
        notice: { kind: "error", message: action.message },
      };
    case "mutationEnded":
      return { ...state, mutation: null };
    case "dismissNotice":
      return { ...state, notice: null };
    default:
      return state;
  }
}

export function memoryActionsDisabled(state: MemoryCenterState) {
  return !state.detail || state.detailState !== "ready" || state.mutation !== null;
}

type TimerScheduler = (
  callback: () => void,
  delay: number,
) => ReturnType<typeof setTimeout>;

export function scheduleOperationNoticeDismissal(
  callback: () => void,
  schedule: TimerScheduler = setTimeout,
) {
  return schedule(callback, OPERATION_NOTICE_MS);
}
