import clsx from "clsx";
import {
  AtSign,
  Copy,
  EditPencil,
  ThumbsUp,
  ThumbsDown,
  Refresh,
  MoreVert,
  InfoCircle,
  Trash as IconoirTrash,
  SidebarExpand,
  LogOut,
  SunLight,
  HalfMoon,
  Computer,
  ChatBubbleEmpty,
  ChatBubbleQuestion,
  Plus,
  CandlestickChart,
  Check,
  RefreshCircle,
  Xmark,
  WarningTriangle,
  ArrowUp,
  ArrowLeft,
  Undo,
  WarningCircle,
  CheckCircle,
  Code,
  Tools,
  Settings,
  Timer,
  Hourglass,
  Brain,
  Page,
  MediaImage,
  Archive,
  MusicNote,
  MediaVideo,
  MultiplePages,
  Search,
  NavArrowDown,
  NavArrowLeft,
  NavArrowRight,
  RotateCameraRight,
  ZoomIn,
  ZoomOut,
  ArrowSeparate,
  ArrowUnion,
  ArrowSeparateVertical,
  ArrowUnionVertical,
  Folder,
  ShareIos,
  GridXmark,
  MenuScale,
  Lock,
  Link,
  LinkSlash,
  Mail,
  OpenNewWindow,
  Pin,
  PinSlash,
  OpenSelectHandGesture,
  Prohibition,
  Table,
  Quote,
  ChatLines,
  Calendar,
  Attachment,
  Shield,
  ShieldCheck,
  ShieldXmark,
  Bell,
  Clock,
  Play,
  SoundHigh,
  MicrophoneMute,
} from "iconoir-react";

// Define our own IconProps interface based on common SVG props
interface IconProps {
  className?: string;
  width?: number | string;
  height?: number | string;
  color?: string;
  strokeWidth?: number | string;
}

// Re-export with our current naming convention for backward compatibility
export const CopyIcon = ({ className, ...props }: IconProps) => (
  <Copy className={className} {...props} />
);

export const EditIcon = ({ className, ...props }: IconProps) => (
  <EditPencil className={className} {...props} />
);

export const ThumbUpIcon = ({ className, ...props }: IconProps) => (
  <ThumbsUp className={className} {...props} />
);

export const ThumbDownIcon = ({ className, ...props }: IconProps) => (
  <ThumbsDown className={className} {...props} />
);

export const RerunIcon = ({ className, ...props }: IconProps) => (
  <Refresh className={className} {...props} />
);

export const MoreVertical = ({ className, ...props }: IconProps) => (
  <MoreVert className={className} {...props} />
);

export const InfoIcon = ({ className, ...props }: IconProps) => (
  <InfoCircle className={className} {...props} />
);

// Keep Info for backward compatibility but mark as deprecated
/** @deprecated Use InfoIcon instead for consistency */
export const Info = InfoIcon;

export const Trash = ({ className, ...props }: IconProps) => (
  <IconoirTrash className={className} {...props} />
);

export const SidebarToggleIcon = ({ className, ...props }: IconProps) => (
  <SidebarExpand className={className} {...props} />
);

export const LogOutIcon = ({ className, ...props }: IconProps) => (
  <LogOut className={className} {...props} />
);

export const SunIcon = ({ className, ...props }: IconProps) => (
  <SunLight className={className} {...props} />
);

export const MoonIcon = ({ className, ...props }: IconProps) => (
  <HalfMoon className={className} {...props} />
);

export const ComputerIcon = ({ className, ...props }: IconProps) => (
  <Computer className={className} {...props} />
);

export const PlusIcon = ({ className, ...props }: IconProps) => (
  <Plus className={className} {...props} />
);

export const CheckIcon = ({ className, ...props }: IconProps) => (
  <Check className={className} {...props} />
);

// Additional utility icons for inline SVG replacements
export const LoadingIcon = ({ className, ...props }: IconProps) => (
  <RefreshCircle className={className} {...props} />
);

export const CloseIcon = ({ className, ...props }: IconProps) => (
  <Xmark className={className} {...props} />
);

export const ErrorIcon = ({ className, ...props }: IconProps) => (
  <Xmark className={className} {...props} />
);

export const WarningIcon = ({ className, ...props }: IconProps) => (
  <WarningTriangle className={className} {...props} />
);

// Additional icons for component replacements
export const ArrowUpIcon = ({ className, ...props }: IconProps) => (
  <ArrowUp className={className} {...props} />
);

export const UndoIcon = ({ className, ...props }: IconProps) => (
  <Undo className={className} {...props} />
);

export const StopIcon = ({ className, ...props }: IconProps) => (
  <svg
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
    {...props}
  >
    <rect x="3" y="3" width="18" height="18" rx="2" />
  </svg>
);

export const WarningCircleIcon = ({ className, ...props }: IconProps) => (
  <WarningCircle className={className} {...props} />
);

export const CheckCircleIcon = ({ className, ...props }: IconProps) => (
  <CheckCircle className={className} {...props} />
);

export const ShieldIcon = ({ className, ...props }: IconProps) => (
  <Shield className={className} {...props} />
);

export const ShieldCheckIcon = ({ className, ...props }: IconProps) => (
  <ShieldCheck className={className} {...props} />
);

export const ShieldXmarkIcon = ({ className, ...props }: IconProps) => (
  <ShieldXmark className={className} {...props} />
);

export const CodeIcon = ({ className, ...props }: IconProps) => (
  <Code className={className} {...props} />
);

// Emoji replacement icons
export const ToolsIcon = ({ className, ...props }: IconProps) => (
  <Tools className={className} {...props} />
);

export const SettingsIcon = ({ className, ...props }: IconProps) => (
  <Settings className={className} {...props} />
);

export const MenuScaleIcon = ({ className, ...props }: IconProps) => (
  <MenuScale className={className} {...props} />
);

export const TimerIcon = ({ className, ...props }: IconProps) => (
  <Timer className={className} {...props} />
);

export const HourglassIcon = ({ className, ...props }: IconProps) => (
  <Hourglass className={className} {...props} />
);

export const BrainIcon = ({ className, ...props }: IconProps) => (
  <Brain className={className} {...props} />
);

// File type icons
export const PageIcon = ({ className, ...props }: IconProps) => (
  <Page className={className} {...props} />
);

export const MediaImageIcon = ({ className, ...props }: IconProps) => (
  <MediaImage className={className} {...props} />
);

export const ArchiveIcon = ({ className, ...props }: IconProps) => (
  <Archive className={className} {...props} />
);

export const MusicNoteIcon = ({ className, ...props }: IconProps) => (
  <MusicNote className={className} {...props} />
);

export const MediaVideoIcon = ({ className, ...props }: IconProps) => (
  <MediaVideo className={className} {...props} />
);

export const MicrophoneMuteIcon = ({ className, ...props }: IconProps) => (
  <MicrophoneMute className={className} {...props} />
);

export const VoiceIcon = ({ className, ...props }: IconProps) => (
  <svg
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    <path
      d="M12 3.5a3.5 3.5 0 0 0-3.5 3.5v5a3.5 3.5 0 1 0 7 0V7A3.5 3.5 0 0 0 12 3.5Z"
      stroke="currentColor"
      strokeWidth="1.5"
      fill="none"
    />
    <path
      d="M8.5 10.5v2a3.5 3.5 0 0 0 7 0v-2"
      stroke="currentColor"
      strokeWidth="1.5"
      fill="none"
      strokeLinecap="round"
    />
    <path
      d="M12 16v3.5"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      fill="none"
    />
    <path
      d="M9.5 19h5"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      fill="none"
    />
  </svg>
);

export const MultiplePagesIcon = ({ className, ...props }: IconProps) => (
  <MultiplePages className={className} {...props} />
);

export const MailIcon = ({ className, ...props }: IconProps) => (
  <Mail className={className} {...props} />
);

export const ChatBubbleIcon = ({ className, ...props }: IconProps) => (
  <ChatBubbleEmpty className={className} {...props} />
);

export const SearchIcon = ({ className, ...props }: IconProps) => (
  <Search className={className} {...props} />
);

export const ArrowLeftIcon = ({ className, ...props }: IconProps) => (
  <ArrowLeft className={className} {...props} />
);

export const ChevronRightIcon = ({ className, ...props }: IconProps) => (
  <NavArrowRight className={className} {...props} />
);

export const ChevronLeftIcon = ({ className, ...props }: IconProps) => (
  <NavArrowLeft className={className} {...props} />
);

export const ZoomInIcon = ({ className, ...props }: IconProps) => (
  <ZoomIn className={className} {...props} />
);

export const ZoomOutIcon = ({ className, ...props }: IconProps) => (
  <ZoomOut className={className} {...props} />
);

/**
 * Diagonal expand/collapse pair. Iconoir draws these arrows horizontally, so
 * the rotation is what makes them read as "grow to the corner" rather than
 * "widen" — the two are otherwise the same glyph.
 */
export const ExpandDiagonalIcon = ({ className, ...props }: IconProps) => (
  <ArrowSeparate className={clsx("-rotate-45", className)} {...props} />
);

export const CollapseDiagonalIcon = ({ className, ...props }: IconProps) => (
  <ArrowUnion className={clsx("-rotate-45", className)} {...props} />
);

/** Vertical expand/collapse pair, for content that only grows in height. */
export const ExpandVerticalIcon = ({ className, ...props }: IconProps) => (
  <ArrowSeparateVertical className={className} {...props} />
);

export const CollapseVerticalIcon = ({ className, ...props }: IconProps) => (
  <ArrowUnionVertical className={className} {...props} />
);

export const RotateClockwiseIcon = ({ className, ...props }: IconProps) => (
  <RotateCameraRight className={className} {...props} />
);

export const ChevronDownIcon = ({ className, ...props }: IconProps) => (
  <NavArrowDown className={className} {...props} />
);

export const OpenNewWindowIcon = ({ className, ...props }: IconProps) => (
  <OpenNewWindow className={className} {...props} />
);

export const FolderIcon = ({ className, ...props }: IconProps) => (
  <Folder className={className} {...props} />
);

export const DocumentIcon = ({ className, ...props }: IconProps) => (
  <Page className={className} {...props} />
);

export const SpreadsheetIcon = ({ className, ...props }: IconProps) => (
  <Page className={className} {...props} />
);

export const TableIcon = ({ className, ...props }: IconProps) => (
  <Table className={className} {...props} />
);

export const PresentationIcon = ({ className, ...props }: IconProps) => (
  <MultiplePages className={className} {...props} />
);

export const ImageIcon = ({ className, ...props }: IconProps) => (
  <MediaImage className={className} {...props} />
);

export const FileTextIcon = ({ className, ...props }: IconProps) => (
  <Page className={className} {...props} />
);

export const ShareIcon = ({ className, ...props }: IconProps) => (
  <ShareIos className={className} {...props} />
);

export const LinkIcon = ({ className, ...props }: IconProps) => (
  <Link className={className} {...props} />
);

export const LinkSlashIcon = ({ className, ...props }: IconProps) => (
  <LinkSlash className={className} {...props} />
);

export const GridXmarkIcon = ({ className, ...props }: IconProps) => (
  <GridXmark className={className} {...props} />
);

export const LockIcon = ({ className, ...props }: IconProps) => (
  <Lock className={className} {...props} />
);

export const QuoteIcon = ({ className, ...props }: IconProps) => (
  <Quote className={className} {...props} />
);

export const ChatBubbleQuestionIcon = ({ className, ...props }: IconProps) => (
  <ChatBubbleQuestion className={className} {...props} />
);

export const ChatLinesIcon = ({ className, ...props }: IconProps) => (
  <ChatLines className={className} {...props} />
);

export const CalendarIcon = ({ className, ...props }: IconProps) => (
  <Calendar className={className} {...props} />
);

export const AttachmentIcon = ({ className, ...props }: IconProps) => (
  <Attachment className={className} {...props} />
);

export const BellIcon = ({ className, ...props }: IconProps) => (
  <Bell className={className} {...props} />
);

export const ClockIcon = ({ className, ...props }: IconProps) => (
  <Clock className={className} {...props} />
);

export const PlayIcon = ({ className, ...props }: IconProps) => (
  <Play className={className} {...props} />
);

export const SpeakerIcon = ({ className, ...props }: IconProps) => (
  <SoundHigh className={className} {...props} />
);

export const PinIcon = ({ className, ...props }: IconProps) => (
  <Pin className={className} {...props} />
);

export const PinSlashIcon = ({ className, ...props }: IconProps) => (
  <PinSlash className={className} {...props} />
);

export const HandIcon = ({ className, ...props }: IconProps) => (
  <OpenSelectHandGesture className={className} {...props} />
);

export const ProhibitionIcon = ({ className, ...props }: IconProps) => (
  <Prohibition className={className} {...props} />
);

export const AtSignIcon = ({ className, ...props }: IconProps) => (
  <AtSign className={className} {...props} />
);

// Iconoir has no "sliders" glyph; CandlestickChart is its vertical-sliders
// lookalike and is used here purely as a filter/sort affordance.
export const FilterSortIcon = ({ className, ...props }: IconProps) => (
  <CandlestickChart className={className} {...props} />
);

// Direct re-exports for convenience (maintaining Iconoir naming)
export {
  Copy,
  EditPencil,
  ThumbsUp,
  ThumbsDown,
  Refresh,
  MoreVert,
  InfoCircle,
  SidebarExpand,
  LogOut,
  SunLight,
  HalfMoon,
  Computer,
  Plus,
  Check,
  RefreshCircle,
  Xmark,
  WarningTriangle,
  ArrowUp,
  WarningCircle,
  CheckCircle,
  Code,
  Page,
  MediaImage,
  Archive,
  MusicNote,
  MediaVideo,
  MultiplePages,
  Search,
  GridXmark,
  Pin,
  PinSlash,
};

// Export the IconProps type for use in other components
export type { IconProps };

export { ResolvedIcon } from "./ResolvedIcon";
export { FileIcon, PackageIcon } from "./LabeledFileIcons";
export type { LabeledFileIconProps } from "./LabeledFileIcons";
