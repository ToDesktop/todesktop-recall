/**
 * Shared types and constants for Recall Desktop SDK integration
 */

// IPC channel names - use unique namespace to avoid conflicts
export const IPC_CHANNELS = {
  // SDK lifecycle
  INIT_SDK: "recall-desktop:init-sdk",
  SHUTDOWN_SDK: "recall-desktop:shutdown-sdk",
  GET_STATUS: "recall-desktop:get-status",

  // Recording management
  START_RECORDING: "recall-desktop:start-recording",
  STOP_RECORDING: "recall-desktop:stop-recording",
  PAUSE_RECORDING: "recall-desktop:pause-recording",
  RESUME_RECORDING: "recall-desktop:resume-recording",
  UPLOAD_RECORDING: "recall-desktop:upload-recording",
  SEND_CHAT_MESSAGE: "recall-desktop:send-chat-message",

  // Desktop audio recording
  PREPARE_DESKTOP_AUDIO: "recall-desktop:prepare-desktop-audio",
  LIST_DEVICES: "recall-desktop:list-devices",
  SET_DESKTOP_AUDIO_DEVICE: "recall-desktop:set-desktop-audio-device",

  // Permission management
  REQUEST_PERMISSION: "recall-desktop:request-permission",

  // Configuration
  SET_CONFIG: "recall-desktop:set-config",
  GET_CONFIG: "recall-desktop:get-config",

  // Event subscription
  SUBSCRIBE_EVENTS: "recall-desktop:subscribe-events",
  UNSUBSCRIBE_EVENTS: "recall-desktop:unsubscribe-events",
} as const;

// Recall SDK Configuration (mirrors RecallAiSdkConfig where applicable)
export interface RecallSdkConfig {
  enabled: boolean;
  apiUrl: string;
  requestPermissionsOnStartup: boolean;
}

// ToDesktop plugin context (subset relevant to this plugin)
export interface PluginContext {
  plugin: {
    todesktop: {
      preferences: [
        {
          id: "enabled";
          name: string;
          description: string;
          type: "checkbox";
          spec: { value?: boolean };
        },
        {
          id: "apiUrl";
          name: string;
          description: string;
          type: "text";
          spec: { value?: string };
        },
        {
          id: "requestPermissionsOnStartup";
          name: string;
          description: string;
          type: "checkbox";
          spec: { value?: boolean };
        }
      ];
    };
  };
}

// Meeting window information from SDK
export interface MeetingWindow {
  id: string;
  title?: string;
  url?: string;
  platform?: string;
  process_name?: string;
}

// Recording request/response types
export interface StartRecordingOptions {
  disableRawMedia?: boolean;
}

export interface StartRecordingRequest extends StartRecordingOptions {
  windowId: string;
  uploadToken: string;
}

export interface StopRecordingRequest {
  windowId: string;
}

export interface PauseRecordingRequest {
  windowId: string;
}

export interface ResumeRecordingRequest {
  windowId: string;
}

export interface UploadRecordingRequest {
  windowId: string;
}

export interface SendChatMessageConfig {
  windowId: string;
  message: string;
  to?: string;
  pin?: boolean;
}

export type AudioDeviceDirection = "input" | "output";

export interface AudioDevice {
  id: string;
  name: string;
  direction: AudioDeviceDirection;
}

export interface SetDesktopAudioDeviceRequest {
  id: string | null;
  direction: AudioDeviceDirection;
}

// These flags describe the installed bridge, not platform or permission availability.
export interface RecallDesktopCapabilities {
  disableRawMedia: boolean;
  sendChatMessage: boolean;
  listDevices: boolean;
  setDesktopAudioDevice: boolean;
  forceRestart: boolean;
}

// SDK Events from Recall SDK (mirror upstream)
export type RecallSdkEventType =
  | "recording-started"
  | "recording-ended"
  | "upload-progress"
  | "meeting-detected"
  | "meeting-updated"
  | "meeting-closed"
  | "sdk-state-change"
  | "error"
  | "provider-error"
  | "media-capture-status"
  | "participant-capture-status"
  | "compliance-message-status"
  | "permissions-granted"
  | "permission-status"
  | "realtime-event"
  | "shutdown"
  | "log"
  | "network-status"
  | "zoom-computer-audio";

export interface RecallSdkEvent {
  type: RecallSdkEventType;
  data: any;
}

// SDK Event payloads
export interface MeetingDetectedEvent {
  window: MeetingWindow;
}

/**
 * @deprecated Use recording-started and recording-ended events instead.
 */
export interface SdkStateChangeEvent {
  sdk: {
    state: {
      code: "recording" | "idle" | "paused";
    };
  };
}

export interface RecordingStartedEvent {
  window: MeetingWindow;
  rawMedia: boolean;
}

export interface RecordingEndedEvent {
  window: MeetingWindow;
}

export interface MeetingClosedEvent {
  window: MeetingWindow;
}

export interface UploadProgressEvent {
  window: { id: string };
  progress: number; // 0-100
}

export interface MeetingUpdatedEvent {
  window: MeetingWindow;
}

export interface MediaCaptureStatusEvent {
  window: MeetingWindow;
  type: "video" | "audio";
  capturing: boolean;
}

export interface ParticipantCaptureStatusEvent {
  window: MeetingWindow;
  participantId: number;
  type: "video" | "audio" | "screenshare";
  capturing: boolean;
}

export interface ComplianceMessageStatusEvent {
  window: MeetingWindow;
  status: "sent" | "timeout" | "cancelled";
}

export interface RealtimeEvent {
  window: MeetingWindow;
  event: string;
  data: any;
}

export interface SdkErrorEvent {
  window?: MeetingWindow;
  type: string;
  message: string;
}

export interface ProviderErrorEvent {
  window: MeetingWindow;
  class: "transcription";
  provider: string;
  providerError?: {
    message: string;
  };
}

export interface PermissionStatusEvent {
  permission: PermissionType;
  granted: boolean;
  status: "granted" | "not_requested" | "denied" | "not_installed" | "error";
  error?: string;
}

export interface ShutdownEvent {
  code: number;
  signal: string;
}

export interface NetworkStatusEvent {
  status: "reconnected" | "disconnected";
}

export interface ZoomComputerAudioEvent {
  window: MeetingWindow;
  status: "connected" | "disconnected";
}

export interface LogEvent {
  level: "debug" | "info" | "warning" | "error";
  message: string;
  subsystem: string;
  category: string;
  window_id: string;
}

// Permission types (mirror upstream)
export type PermissionType =
  | "accessibility"
  | "accessibility-teams"
  | "accessibility-zoom"
  | "accessibility-browser"
  | "screen-capture"
  | "microphone"
  | "system-audio"
  | "full-disk-access"
  | "teams-automation"
  | "browser-automation"
  | "zoom-raw-media";

// Platform accessibility statuses are observable; request accessibility for setup.
export type RequestablePermissionType = Exclude<
  PermissionType,
  "accessibility-teams" | "accessibility-zoom" | "accessibility-browser"
>;

export interface RequestPermissionOptions {
  /** Allow Raw Media setup to restart the meeting app or browser during a call. Defaults to false. */
  forceRestart?: boolean;
}

// API Response types
export interface ApiResponse<T = any> {
  success: boolean;
  message: string;
  data?: T;
}

// Plugin status
export interface PluginStatus {
  initialized: boolean;
  sdkInitialized: boolean;
  version: string;
  config: RecallSdkConfig;
  sdkState?: "recording" | "idle" | "paused";
  permissions?: {
    accessibility: boolean;
    screenCapture: boolean;
    microphone: boolean;
    systemAudio: boolean;
    fullDiskAccess: boolean;
  };
}

// Error types
export class RecallSdkError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
    this.name = "RecallSdkError";
  }
}

// SDK Initialization options
export interface SdkInitOptions {
  apiUrl: string;
  acquirePermissionsOnStartup?: Exclude<
    RequestablePermissionType,
    "teams-automation" | "browser-automation" | "zoom-raw-media"
  >[];
  restartOnError?: boolean;
}

// Desktop audio recording response
export interface PrepareDesktopAudioRecordingConfig {
  [key: string]: any;
}

export interface PrepareDesktopAudioResponse {
  windowId: string;
}
