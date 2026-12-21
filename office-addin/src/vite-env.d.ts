/// <reference types="vite/client" />
/// <reference types="office-js" />

/** `office-js/<snapshot version>`, defined by vite.config.ts and vitest.config.ts. */
declare const __OFFICE_JS_RUNTIME_PATH__: string;

declare module "*.po" {
  import type { Messages } from "@lingui/core";

  export const messages: Messages;
}

interface ImportMetaEnv {
  readonly VITE_MSAL_CLIENT_ID?: string;
  readonly VITE_MSAL_AUTHORITY?: string;
  readonly VITE_ASSISTANTS_ENABLED?: string;
  readonly VITE_ASSISTANTS_DELEGATION_ENABLED?: string;
  readonly VITE_ASSISTANTS_DELEGATION_ALLOW_BACKGROUND?: string;
  readonly VITE_ASSISTANTS_DELEGATION_DEDICATED_PICKER?: string;
  readonly VITE_DELEGATION_TASKS_ENABLED?: string;
  readonly VITE_DELEGATION_TASKS_ALLOW_ASYNC?: string;
  readonly VITE_WORD_FORCE_IMPORT_APPLY?: string;
}

interface OfficeAddinWordApplyHostSettings {
  in_place?: boolean;
  /** Defaults: "allowed" on Word PC and Mac, "off" on Word for the web. */
  whole_document_import?: "allowed" | "confirm" | "off";
  package_read?: boolean;
}

interface OfficeAddinCommentWriteSettings {
  /** "copy" offers Copy comment and Show passage instead of writing. */
  add?: "post" | "copy";
  respond?: "post" | "copy";
  modify?: "post" | "copy";
  /** False posts every new comment under the user's name with the label. */
  assistant_author?: boolean;
  max_rows?: { add?: number; respond?: number; modify?: number };
}

interface OfficeAddinPowerPointLimits {
  changes_per_call?: number;
  slides_per_inserted_file?: number;
  slide_pictures_per_answer?: number;
  layouts_per_read?: number;
  kb_per_template_picture?: number;
  kb_template_pictures_total?: number;
  kb_per_inserted_file?: number;
  kb_per_master_file?: number;
  template_file_timeout_ms?: number;
  template_copies_per_pane?: number;
  footer_evidence_slides?: number;
  footer_majority_percent?: number;
  characters_per_footer?: number;
}

/** Fit and evening-out of slide text; see powerpointFitSetting. */
interface OfficeAddinPowerPointFit {
  min_title_pt?: number;
  min_text_pt?: number;
  min_small_text_pt?: number;
  min_size_share_permille?: number;
  title_group_min_share_permille?: number;
  title_size_spread_tenth_pt?: number;
  title_position_tenth_pt?: number;
  slack_lines?: number;
  slides_compared?: number;
  even_out?: boolean;
  /** Typefaces the pane's table does not know, or measures to override, by name. */
  face_factors?: Record<
    string,
    {
      width_permille?: number;
      bold_width_permille?: number;
      line_height_permille?: number;
    }
  >;
}

/** Weights of the structure features that give a layout its role; see powerpointLayoutRoles. */
interface OfficeAddinPowerPointLayoutRoleWeights {
  type?: number;
  body?: number;
  agenda_grid?: number;
  two_bodies?: number;
  big_title?: number;
  field_under_title?: number;
  picture?: number;
  chart_or_table?: number;
  free_area?: number;
  order?: number;
}

interface OfficeAddinDefaultSettings {
  mode?: "resume" | "ask" | "new";
  /** generation.pictures_per_message: the pictures tools may show the model in one answer. */
  pictures_per_answer?: number;
  compose_inherits_from_read?: boolean;
  word_include_document?: boolean;
  /** Deployment switches per Word host; see wordApplyPolicy. */
  word_apply?: {
    pc?: OfficeAddinWordApplyHostSettings;
    mac?: OfficeAddinWordApplyHostSettings;
    web?: OfficeAddinWordApplyHostSettings;
  };
  comment_label?: string;
  comment_author?: "user" | "assistant";
  comment_author_enforced?: boolean;
  comment_assistant_author?: string;
  /** Deployment switches for comment actions; see wordCommentPolicy. */
  comment_writes?: OfficeAddinCommentWriteSettings;
  /** Unset keys keep the pane's defaults; see powerpointLimits. */
  powerpoint_limits?: OfficeAddinPowerPointLimits;
  powerpoint_fit?: OfficeAddinPowerPointFit;
  powerpoint_layout_roles?: {
    weights?: OfficeAddinPowerPointLayoutRoleWeights;
  };
}

interface Window {
  MS_OFFICE_ADDIN_DEFAULT_SETTINGS?: OfficeAddinDefaultSettings;
  /** Kill switch: every Word document plan uses the full-document import. */
  WORD_FORCE_IMPORT_APPLY?: boolean;
  /** Development and native probes: write in place on every host, whatever the deployment says. */
  WORD_IN_PLACE_APPLY?: boolean;
  /** Development and native probes: read every paragraph ID as missing, as perpetual Office does. */
  WORD_FORCE_NO_PARAGRAPH_IDS?: boolean;
}
