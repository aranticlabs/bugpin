import type { CategorySettings } from './categories';
import type { LauncherTextBundle, ThemeColors } from './types';
import type { ProfileCapture, ProfileLauncher } from './widget-profiles';

export interface PublicWidgetLauncher extends Omit<
  ProfileLauncher,
  'buttonText' | 'tooltipText' | 'absentTexts'
> {
  buttonText: LauncherTextBundle;
  tooltipText: LauncherTextBundle;
}

export type PublicWidgetDialog = {
  [K in keyof ThemeColors as `dialog${Capitalize<K>}`]-?: string;
} & {
  dialogTitle: LauncherTextBundle;
  dialogTitlePlaceholder: LauncherTextBundle;
  dialogDescriptionPlaceholder: LauncherTextBundle;
  dialogSubmitButtonText: LauncherTextBundle;
  dialogShowPriority: boolean;
};

export interface PublicWidgetCapture extends Pick<
  ProfileCapture,
  | 'useScreenCaptureAPI'
  | 'maxRecordingDurationSeconds'
  | 'recordingQuality'
  | 'liveAnnotationSelectorAttributes'
> {
  features: {
    screenshot: boolean;
    annotation: boolean;
    liveAnnotation: boolean;
    screenRecording: boolean;
    recordingMicrophone: boolean;
  };
  captureMethod: 'visible' | 'fullpage' | 'element';
  maxScreenshotSizeMb: number;
}

export interface PublicWidgetPurpose extends CategorySettings {
  dialog: PublicWidgetDialog;
  capture: PublicWidgetCapture;
}

type IndividualPurpose = PublicWidgetPurpose & { launcher: PublicWidgetLauncher };
type CombinedPurpose = PublicWidgetPurpose & { launcher?: never };

export type PublicWidgetProfile =
  | {
      launcherMode: 'combined';
      combinedLauncher: PublicWidgetLauncher;
      reports: CombinedPurpose;
      feedback: CombinedPurpose;
    }
  | {
      launcherMode: 'separate';
      mobileLauncher?: PublicWidgetLauncher;
      combinedLauncher?: never;
      reports: IndividualPurpose;
      feedback: IndividualPurpose;
    }
  | {
      launcherMode: 'combined' | 'separate';
      combinedLauncher?: never;
      reports: IndividualPurpose;
      feedback?: never;
    }
  | {
      launcherMode: 'combined' | 'separate';
      combinedLauncher?: never;
      reports?: never;
      feedback: IndividualPurpose;
    };
