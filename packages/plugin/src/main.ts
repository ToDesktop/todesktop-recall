/**
 * ToDesktop Recall Desktop SDK Plugin - Main Process
 *
 * This file runs in Electron's main process and handles:
 * - Recall Desktop SDK integration and lifecycle management
 * - IPC communication with renderer processes
 * - Meeting detection and recording management
 * - Event forwarding from SDK to frontend
 */

import { ipcMain } from "electron";
import {
  IPC_CHANNELS,
  ApiResponse,
  PluginStatus,
  RecallSdkError,
  StartRecordingRequest,
  SendChatMessageConfig,
  AudioDevice,
  SetDesktopAudioDeviceRequest,
  StopRecordingRequest,
  PauseRecordingRequest,
  ResumeRecordingRequest,
  UploadRecordingRequest,
  PermissionType,
  RequestPermissionOptions,
  SdkInitOptions,
  PrepareDesktopAudioRecordingConfig,
  PrepareDesktopAudioResponse,
  RecallSdkConfig,
  RecallSdkEventType,
  PluginContext,
} from "./shared";
import { recallSdkStore, setPluginContext } from "./store";
import RecallAiSdk from "@recallai/desktop-sdk";

class RecallDesktopMain {
  private version = "1.3.27";
  private isInitialized = false;
  private subscriptions: Map<RecallSdkEventType, Map<number, number>> =
    new Map();
  private trackedWebContents = new Map<number, Electron.WebContents>();
  private sdkEventHandlers = new Map<RecallSdkEventType, (evt: any) => void>();
  private readonly eventSideEffects: Partial<
    Record<RecallSdkEventType, (evt: any) => void>
  > = {
    shutdown: () => {
      recallSdkStore.clearState();
    },
  };

  async initialize(): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    if (!recallSdkStore.isEnabled()) {
      console.log("RecallDesktopMain: Plugin is disabled");
      return;
    }

    try {
      // Initialize plugin store
      await recallSdkStore.initialize();

      // Register IPC handlers
      this.registerIpcHandlers();

      // SDK will now be initialized on-demand via IPC

      this.isInitialized = true;
      console.log("RecallDesktopMain: Main process initialized");
    } catch (error) {
      console.error(
        "RecallDesktopMain: Failed to initialize main process:",
        error
      );
      throw error;
    }
  }

  private async initializeSdk(): Promise<void> {
    try {
      const config = recallSdkStore.getConfig();

      const sdkOptions: SdkInitOptions = {
        apiUrl: config.apiUrl,
        acquirePermissionsOnStartup: config.requestPermissionsOnStartup
          ? ["accessibility", "screen-capture", "microphone", "system-audio"]
          : undefined,
        restartOnError: true,
      };

      console.log("RecallDesktopMain: SDK options:", sdkOptions);

      // Initialize the Recall SDK
      await RecallAiSdk.init(sdkOptions);

      recallSdkStore.setSdkInitialized(true);
      console.log("RecallDesktopMain: SDK initialized successfully");
    } catch (error) {
      console.error("RecallDesktopMain: Failed to initialize SDK:", error);
      throw new RecallSdkError("SDK initialization failed", "SDK_INIT_ERROR");
    }
  }

  private broadcastEvent(type: RecallSdkEventType, data: any): void {
    const channel = `recall-desktop:event:${type}`;
    const subs = this.subscriptions.get(type);
    if (!subs) return;
    subs.forEach((_count, wcId) => {
      const wc = this.trackedWebContents.get(wcId);
      if (!wc) return;
      try {
        wc.send(channel, data);
      } catch (err) {
        console.error(
          "RecallDesktopMain: Failed to send event to webContents",
          wcId,
          err
        );
      }
    });
  }

  private ensureSdkListener(eventType: RecallSdkEventType): void {
    if (this.sdkEventHandlers.has(eventType)) {
      return;
    }

    const handler = (evt: any) => {
      this.handleSdkEvent(eventType, evt);
    };

    this.sdkEventHandlers.set(eventType, handler);
    RecallAiSdk.addEventListener(eventType as any, handler);
  }

  private handleSdkEvent(eventType: RecallSdkEventType, evt: any): void {
    if (eventType === "error") {
      console.error("RecallDesktopMain: SDK error:", evt);
    } else {
      console.log(`RecallDesktopMain: ${eventType}`, evt);
    }

    const sideEffect = this.eventSideEffects[eventType];
    if (sideEffect) {
      try {
        sideEffect(evt);
      } catch (error) {
        console.error(
          "RecallDesktopMain: Side effect failed for",
          eventType,
          error
        );
      }
    }

    this.broadcastEvent(eventType, evt);
  }

  private registerIpcHandlers(): void {
    const addDestroyedCleanup = (wc: Electron.WebContents) => {
      const id = wc.id;
      if (this.trackedWebContents.has(id)) return;
      this.trackedWebContents.set(id, wc);
      wc.once("destroyed", () => {
        // Remove this wc from all subscriptions
        this.subscriptions.forEach((map) => {
          map.delete(id);
        });
        this.trackedWebContents.delete(id);
      });
    };

    // Subscribe to events
    ipcMain.handle(
      IPC_CHANNELS.SUBSCRIBE_EVENTS,
      async (event, eventType: RecallSdkEventType): Promise<ApiResponse> => {
        try {
          const wc = event.sender;
          addDestroyedCleanup(wc);
          let map = this.subscriptions.get(eventType);
          if (!map) {
            map = new Map();
            this.subscriptions.set(eventType, map);
          }
          const id = wc.id;
          const prev = map.get(id) || 0;
          map.set(id, prev + 1);
          this.ensureSdkListener(eventType);
          return { success: true, message: `Subscribed to ${eventType}` };
        } catch (error) {
          console.error("RecallDesktopMain: subscribe-events failed", error);
          return { success: false, message: "Failed to subscribe to events" };
        }
      }
    );

    // Unsubscribe from events
    ipcMain.handle(
      IPC_CHANNELS.UNSUBSCRIBE_EVENTS,
      async (event, eventType: RecallSdkEventType): Promise<ApiResponse> => {
        try {
          const wc = event.sender;
          const map = this.subscriptions.get(eventType);
          if (map) {
            const id = wc.id;
            const prev = map.get(id) || 0;
            if (prev <= 1) map.delete(id);
            else map.set(id, prev - 1);
          }
          return { success: true, message: `Unsubscribed from ${eventType}` };
        } catch (error) {
          console.error("RecallDesktopMain: unsubscribe-events failed", error);
          return {
            success: false,
            message: "Failed to unsubscribe from events",
          };
        }
      }
    );
    // Initialize SDK
    ipcMain.handle(IPC_CHANNELS.INIT_SDK, async (): Promise<ApiResponse> => {
      try {
        if (!recallSdkStore.isEnabled()) {
          throw new RecallSdkError("Plugin is disabled", "PLUGIN_DISABLED");
        }

        if (recallSdkStore.isSdkInitialized()) {
          return { success: true, message: "SDK already initialized" };
        }

        await this.initializeSdk();
        return { success: true, message: "SDK initialized successfully" };
      } catch (error) {
        console.error("RecallDesktopMain: SDK initialization failed:", error);
        return {
          success: false,
          message:
            error instanceof RecallSdkError
              ? error.message
              : "SDK initialization failed",
        };
      }
    });

    // Shutdown SDK
    ipcMain.handle(
      IPC_CHANNELS.SHUTDOWN_SDK,
      async (): Promise<ApiResponse> => {
        try {
          await (RecallAiSdk.shutdown as any)();
          recallSdkStore.clearState();
          return { success: true, message: "SDK shutdown successfully" };
        } catch (error) {
          console.error("RecallDesktopMain: SDK shutdown failed:", error);
          return { success: false, message: "SDK shutdown failed" };
        }
      }
    );

    // Get plugin status
    ipcMain.handle(IPC_CHANNELS.GET_STATUS, async (): Promise<PluginStatus> => {
      return {
        initialized: this.isInitialized,
        sdkInitialized: recallSdkStore.isSdkInitialized(),
        version: this.version,
        config: recallSdkStore.getConfig(),
      };
    });

    // Start recording
    ipcMain.handle(
      IPC_CHANNELS.START_RECORDING,
      async (event, request: StartRecordingRequest): Promise<ApiResponse> => {
        try {
          if (!recallSdkStore.isSdkInitialized()) {
            throw new RecallSdkError(
              "SDK not initialized",
              "SDK_NOT_INITIALIZED"
            );
          }

          if (request.disableRawMedia !== undefined && typeof request.disableRawMedia !== "boolean") {
            throw new RecallSdkError("disableRawMedia must be a boolean", "INVALID_ARGUMENT");
          }

          const config: StartRecordingRequest = {
            windowId: request.windowId,
            uploadToken: request.uploadToken,
          };
          if (request.disableRawMedia !== undefined) {
            config.disableRawMedia = request.disableRawMedia;
          }
          await RecallAiSdk.startRecording(config);
          return { success: true, message: "Recording started successfully" };
        } catch (error) {
          console.error("RecallDesktopMain: Start recording failed:", error);
          return {
            success: false,
            message:
              error instanceof RecallSdkError
                ? error.message
                : "Failed to start recording",
          };
        }
      }
    );

    // Send a message through an active Raw Media recording
    ipcMain.handle(
      IPC_CHANNELS.SEND_CHAT_MESSAGE,
      async (_event, request: SendChatMessageConfig): Promise<ApiResponse> => {
        try {
          if (!request || typeof request.windowId !== "string" || !request.windowId.trim()) {
            throw new RecallSdkError("windowId must be a non-empty string", "INVALID_ARGUMENT");
          }
          if (typeof request.message !== "string" || request.message.length < 1 || request.message.length > 4096) {
            throw new RecallSdkError("message must contain between 1 and 4096 characters", "INVALID_ARGUMENT");
          }
          if (request.to !== undefined && (typeof request.to !== "string" || !request.to.trim())) {
            throw new RecallSdkError("to must be a non-empty string", "INVALID_ARGUMENT");
          }
          if (request.pin !== undefined && typeof request.pin !== "boolean") {
            throw new RecallSdkError("pin must be a boolean", "INVALID_ARGUMENT");
          }
          if (!recallSdkStore.isSdkInitialized()) {
            throw new RecallSdkError("SDK not initialized", "SDK_NOT_INITIALIZED");
          }
          const config: SendChatMessageConfig = {
            windowId: request.windowId,
            message: request.message,
          };
          if (request.to !== undefined) config.to = request.to;
          if (request.pin !== undefined) config.pin = request.pin;
          await RecallAiSdk.sendChatMessage(config);
          return { success: true, message: "Chat message accepted by the SDK" };
        } catch (error) {
          return {
            success: false,
            message: error instanceof Error ? error.message : "Failed to send chat message",
          };
        }
      }
    );

    // Stop recording
    ipcMain.handle(
      IPC_CHANNELS.STOP_RECORDING,
      async (event, request: StopRecordingRequest): Promise<ApiResponse> => {
        try {
          await (RecallAiSdk.stopRecording as any)({
            windowId: request.windowId,
          });
          return { success: true, message: "Recording stopped successfully" };
        } catch (error) {
          console.error("RecallDesktopMain: Stop recording failed:", error);
          return { success: false, message: "Failed to stop recording" };
        }
      }
    );

    // Pause recording
    ipcMain.handle(
      IPC_CHANNELS.PAUSE_RECORDING,
      async (event, request: PauseRecordingRequest): Promise<ApiResponse> => {
        try {
          await (RecallAiSdk.pauseRecording as any)({
            windowId: request.windowId,
          });
          return { success: true, message: "Recording paused successfully" };
        } catch (error) {
          console.error("RecallDesktopMain: Pause recording failed:", error);
          return { success: false, message: "Failed to pause recording" };
        }
      }
    );

    // Resume recording
    ipcMain.handle(
      IPC_CHANNELS.RESUME_RECORDING,
      async (event, request: ResumeRecordingRequest): Promise<ApiResponse> => {
        try {
          await (RecallAiSdk.resumeRecording as any)({
            windowId: request.windowId,
          });
          return { success: true, message: "Recording resumed successfully" };
        } catch (error) {
          console.error("RecallDesktopMain: Resume recording failed:", error);
          return { success: false, message: "Failed to resume recording" };
        }
      }
    );

    // Upload recording
    ipcMain.handle(
      IPC_CHANNELS.UPLOAD_RECORDING,
      async (event, request: UploadRecordingRequest): Promise<ApiResponse> => {
        try {
          await (RecallAiSdk.uploadRecording as any)({
            windowId: request.windowId,
          });
          return {
            success: true,
            message: "Upload request accepted. Recall now streams recordings during capture, so this call is retained for compatibility only.",
          };
        } catch (error) {
          console.error("RecallDesktopMain: Upload recording failed:", error);
          return { success: false, message: "Failed to upload recording" };
        }
      }
    );

    // Prepare desktop audio recording
    ipcMain.handle(
      IPC_CHANNELS.PREPARE_DESKTOP_AUDIO,
      async (
        _event,
        config?: PrepareDesktopAudioRecordingConfig
      ): Promise<ApiResponse<PrepareDesktopAudioResponse>> => {
        try {
          const windowId = await (
            RecallAiSdk.prepareDesktopAudioRecording as any
          )(config);
          return {
            success: true,
            message: "Desktop audio recording prepared successfully",
            data: { windowId },
          };
        } catch (error) {
          console.error(
            "RecallDesktopMain: Prepare desktop audio failed:",
            error
          );
          return {
            success: false,
            message: "Failed to prepare desktop audio recording",
          };
        }
      }
    );

    // List devices for Windows desktop audio recordings
    ipcMain.handle(
      IPC_CHANNELS.LIST_DEVICES,
      async (): Promise<ApiResponse<AudioDevice[]>> => {
        try {
          if (!recallSdkStore.isSdkInitialized()) {
            throw new RecallSdkError("SDK not initialized", "SDK_NOT_INITIALIZED");
          }
          const devices = await RecallAiSdk.listDevices();
          return { success: true, message: "Audio devices retrieved successfully", data: devices };
        } catch (error) {
          return {
            success: false,
            message: error instanceof Error ? error.message : "Failed to list audio devices",
          };
        }
      }
    );

    // Select a device for Windows desktop audio recordings
    ipcMain.handle(
      IPC_CHANNELS.SET_DESKTOP_AUDIO_DEVICE,
      async (_event, request: SetDesktopAudioDeviceRequest): Promise<ApiResponse> => {
        try {
          if (!request || (request.id !== null && (typeof request.id !== "string" || !request.id.trim()))) {
            throw new RecallSdkError("id must be a non-empty string or null", "INVALID_ARGUMENT");
          }
          if (request.direction !== "input" && request.direction !== "output") {
            throw new RecallSdkError("direction must be input or output", "INVALID_ARGUMENT");
          }
          if (!recallSdkStore.isSdkInitialized()) {
            throw new RecallSdkError("SDK not initialized", "SDK_NOT_INITIALIZED");
          }
          await RecallAiSdk.setDesktopAudioDevice(request.id, request.direction);
          return { success: true, message: "Desktop audio device selected successfully" };
        } catch (error) {
          return {
            success: false,
            message: error instanceof Error ? error.message : "Failed to select desktop audio device",
          };
        }
      }
    );

    // Request permission
    ipcMain.handle(
      IPC_CHANNELS.REQUEST_PERMISSION,
      async (
        _event,
        permission: PermissionType,
        options?: RequestPermissionOptions
      ): Promise<ApiResponse> => {
        try {
          if (
            permission === "accessibility-teams" ||
            permission === "accessibility-zoom" ||
            permission === "accessibility-browser"
          ) {
            return {
              success: false,
              message: `${permission} is a status-only permission. Request accessibility instead.`,
            };
          }
          if (
            options !== undefined &&
            (options === null || typeof options !== "object" || Array.isArray(options))
          ) {
            return { success: false, message: "Permission options must be an object" };
          }
          const forceRestart = options?.forceRestart;
          if (forceRestart !== undefined && typeof forceRestart !== "boolean") {
            return { success: false, message: "forceRestart must be a boolean" };
          }
          if (forceRestart === undefined) {
            await RecallAiSdk.requestPermission(permission);
          } else {
            await RecallAiSdk.requestPermission(permission, { forceRestart });
          }
          return {
            success: true,
            message: `Permission request sent for ${permission}`,
          };
        } catch (error) {
          console.error("RecallDesktopMain: Request permission failed:", error);
          return { success: false, message: "Failed to request permission" };
        }
      }
    );

    // Set configuration
    ipcMain.handle(
      IPC_CHANNELS.SET_CONFIG,
      async (event, config: Partial<RecallSdkConfig>): Promise<ApiResponse> => {
        try {
          recallSdkStore.setConfig(config);

          // If SDK settings changed and SDK is initialized, reinitialize
          if (
            recallSdkStore.isSdkInitialized() &&
            (config.apiUrl || config.requestPermissionsOnStartup !== undefined)
          ) {
            console.log(
              "RecallDesktopMain: Reinitializing SDK due to configuration change"
            );
            await (RecallAiSdk.shutdown as any)();
            await this.initializeSdk();
          }

          return {
            success: true,
            message: "Configuration updated successfully",
          };
        } catch (error) {
          console.error(
            "RecallDesktopMain: Failed to set configuration:",
            error
          );
          return { success: false, message: "Failed to update configuration" };
        }
      }
    );

    // Get configuration
    ipcMain.handle(
      IPC_CHANNELS.GET_CONFIG,
      async (): Promise<ApiResponse<RecallSdkConfig>> => {
        return {
          success: true,
          message: "Configuration retrieved successfully",
          data: recallSdkStore.getConfig(),
        };
      }
    );
  }
}

// Initialize plugin
export const recallDesktopMain = new RecallDesktopMain();

export default (context: PluginContext): void => {
  setPluginContext(context);
  recallDesktopMain.initialize().catch(() => undefined);
};
