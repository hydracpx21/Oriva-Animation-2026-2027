import type { ComponentProps } from 'react';
import {
  Aperture,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowRightFromSquare,
  ArrowRightToSquare,
  ArrowRotateLeft,
  ArrowRotateRight,
  ArrowUp,
  ArrowUpFromLine,
  ArrowUpRightFromSquare,
  ArrowsExpand,
  ArrowsOppositeToDots,
  ArrowsRotateRight,
  Bars,
  Box,
  Boxes3,
  Brush,
  BucketPaint,
  Bulb,
  Camera,
  ChartColumn,
  ChartLine,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsCollapseToLine,
  ChevronsCollapseVertical,
  ChevronsExpandVertical,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleExclamation,
  CircleInfo,
  CirclePause,
  CirclePlay,
  CircleStop,
  CircleXmark,
  Clock,
  Cloud,
  Code,
  CodeFork,
  Compass,
  Copy,
  Cpu,
  Cube,
  Cubes3,
  Cubes3Overlap,
  Database,
  Diamond,
  Display,
  Droplet,
  Eye,
  EyeSlash,
  FaceSmile,
  File,
  FileArrowDown,
  FileArrowUp,
  FileCode,
  FilePlus,
  FileText,
  FileZipper,
  Filmstrip,
  Flame,
  Folder,
  FolderCode,
  FolderFlows,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Font,
  Gear,
  Globe,
  Hand,
  HardDrive,
  Headphones,
  Heart,
  Layers,
  Layers3Diagonal,
  LayersVertical,
  LayoutCellsLarge,
  LayoutColumns,
  LayoutList,
  LayoutRows,
  Link,
  Lock,
  LockOpen,
  MagicWand,
  Magnet,
  Magnifier,
  Microphone,
  Moon,
  MusicNote,
  NodesDown,
  NodesRight,
  Palette,
  Pause,
  Pencil,
  PencilToSquare,
  Person,
  PersonGear,
  Persons,
  Picture,
  Play,
  Plus,
  Power,
  Rocket,
  Route,
  Scissors,
  Server,
  Shapes3,
  Shapes4,
  Shield,
  ShieldCheck,
  Sliders,
  SlidersVertical,
  Smartphone,
  Sparkles,
  SparklesFill,
  Sphere,
  Square,
  SquareBars,
  SquareBrackets,
  SquareCheck,
  SquareDashed,
  Star,
  Stop,
  Sun,
  Tag,
  Target,
  Terminal,
  TrashBin,
  TriangleExclamation,
  TriangleUp,
  Video,
  Volume,
  VolumeSlash,
  VolumeXmark,
  Wrench,
  Xmark,
  Bookmark,
  Thunderbolt,
  Envelope,
  Key,
  Bug,
  PlugConnection,
  Puzzle,
  MagnifierPlus,
  MagnifierMinus,
  Minus,
  Keyboard,
  LinkSlash,
  FloppyDisk,
  LayoutSideContentLeft,
  LayoutSideContentRight,
  Frame,
  BackwardStep,
  Medal,
  ShieldExclamation,
  SquarePlus,
  Pulse,
  BranchesRight,
  FaceRobot,
  TShirt,
  CopyPlus,
  Comment,
  FolderArrowUpIn,
  LayoutCells,
  ArrowsExpandHorizontal,
  ChevronsCollapseUpRight,
  ChevronsExpandUpRight,
  SquareDashedCircle,
  SquareArticle,
  ArrowRightArrowLeft,
  ArrowLeftFromLine,
  BookOpen,
} from '@gravity-ui/icons';
import type { ObjectKind, Ui2DKind } from '../../types';

export type PrismIconProps = ComponentProps<'svg'> & {
  size?: number;
};

/**
 * Wraps any @gravity-ui/icons SVG component (817+ official icons) with unified sizing
 * for the PRISM ENGINE editor UI.
 */
function wrapIcon(Icon: React.ComponentType<ComponentProps<'svg'>>) {
  return function PrismIcon({ size = 14, width, height, ...rest }: PrismIconProps) {
    return (
      <Icon
        width={width ?? size}
        height={height ?? size}
        aria-hidden={rest['aria-label'] ? undefined : true}
        {...rest}
      />
    );
  };
}

export const PrismIcons = {
  // 3D & Scene objects
  Cube: wrapIcon(Cube),
  Cubes3: wrapIcon(Cubes3),
  Cubes3Overlap: wrapIcon(Cubes3Overlap),
  Sphere: wrapIcon(Sphere),
  Shapes3: wrapIcon(Shapes3),
  Shapes4: wrapIcon(Shapes4),
  Box: wrapIcon(Box),
  Boxes3: wrapIcon(Boxes3),
  Layers: wrapIcon(Layers),
  Layers3D: wrapIcon(Layers3Diagonal),
  LayersVertical: wrapIcon(LayersVertical),
  Terrain: wrapIcon(TriangleUp),
  Empty: wrapIcon(CircleDashed),
  Circle: wrapIcon(Circle),
  Diamond: wrapIcon(Diamond),
  Star: wrapIcon(Star),
  Bookmark: wrapIcon(Bookmark),
  Bolt: wrapIcon(Thunderbolt),

  // Lighting, Camera & Rendering
  Sun: wrapIcon(Sun),
  Moon: wrapIcon(Moon),
  Bulb: wrapIcon(Bulb),
  Camera: wrapIcon(Camera),
  Video: wrapIcon(Video),
  Aperture: wrapIcon(Aperture),
  Filmstrip: wrapIcon(Filmstrip),
  Display: wrapIcon(Display),
  Smartphone: wrapIcon(Smartphone),
  Globe: wrapIcon(Globe),
  Cloud: wrapIcon(Cloud),

  // Characters, Animation, VFX & Physics
  Person: wrapIcon(Person),
  Persons: wrapIcon(Persons),
  PersonRig: wrapIcon(PersonGear),
  Smile: wrapIcon(FaceSmile),
  Flame: wrapIcon(Flame),
  Sparkles: wrapIcon(Sparkles),
  SparklesFill: wrapIcon(SparklesFill),
  MagicWand: wrapIcon(MagicWand),
  Droplet: wrapIcon(Droplet),
  Route: wrapIcon(Route),
  Clock: wrapIcon(Clock),
  Rocket: wrapIcon(Rocket),
  Shield: wrapIcon(Shield),
  ShieldCheck: wrapIcon(ShieldCheck),
  Target: wrapIcon(Target),
  Compass: wrapIcon(Compass),
  Magnet: wrapIcon(Magnet),
  Hand: wrapIcon(Hand),
  Move: wrapIcon(ArrowsOppositeToDots),

  // Materials, Textures & Painting
  Palette: wrapIcon(Palette),
  Brush: wrapIcon(Brush),
  BucketPaint: wrapIcon(BucketPaint),
  Picture: wrapIcon(Picture),

  // Files, Folders & Code
  File: wrapIcon(File),
  FileCode: wrapIcon(FileCode),
  FileText: wrapIcon(FileText),
  FileZipper: wrapIcon(FileZipper),
  FilePlus: wrapIcon(FilePlus),
  FileArrowUp: wrapIcon(FileArrowUp),
  FileArrowDown: wrapIcon(FileArrowDown),
  Folder: wrapIcon(Folder),
  FolderOpen: wrapIcon(FolderOpen),
  FolderPlus: wrapIcon(FolderPlus),
  FolderCode: wrapIcon(FolderCode),
  FolderFlows: wrapIcon(FolderFlows),
  FolderTree: wrapIcon(FolderTree),
  Code: wrapIcon(Code),
  CodeFork: wrapIcon(CodeFork),
  Terminal: wrapIcon(Terminal),
  NodesRight: wrapIcon(NodesRight),
  NodesDown: wrapIcon(NodesDown),
  Database: wrapIcon(Database),
  HardDrive: wrapIcon(HardDrive),
  Server: wrapIcon(Server),
  Cpu: wrapIcon(Cpu),
  Archive: wrapIcon(FileZipper),

  // Audio
  Music: wrapIcon(MusicNote),
  Volume: wrapIcon(Volume),
  VolumeSlash: wrapIcon(VolumeSlash),
  VolumeXmark: wrapIcon(VolumeXmark),
  Headphones: wrapIcon(Headphones),
  Microphone: wrapIcon(Microphone),

  // 2D UI Controls
  Font: wrapIcon(Font),
  Square: wrapIcon(Square),
  SquareCheck: wrapIcon(SquareCheck),
  SquareDashed: wrapIcon(SquareDashed),
  SquareBars: wrapIcon(SquareBars),
  SquareBrackets: wrapIcon(SquareBrackets),
  LayoutCells: wrapIcon(LayoutCellsLarge),
  LayoutColumns: wrapIcon(LayoutColumns),
  LayoutRows: wrapIcon(LayoutRows),
  LayoutList: wrapIcon(LayoutList),
  Bars: wrapIcon(Bars),

  // Playback & Editor Actions
  Play: wrapIcon(Play),
  Pause: wrapIcon(Pause),
  Stop: wrapIcon(Stop),
  CirclePlay: wrapIcon(CirclePlay),
  CirclePause: wrapIcon(CirclePause),
  CircleStop: wrapIcon(CircleStop),
  Plus: wrapIcon(Plus),
  Search: wrapIcon(Magnifier),
  Settings: wrapIcon(Gear),
  Wrench: wrapIcon(Wrench),
  Sliders: wrapIcon(Sliders),
  SlidersVertical: wrapIcon(SlidersVertical),
  Eye: wrapIcon(Eye),
  EyeSlash: wrapIcon(EyeSlash),
  Lock: wrapIcon(Lock),
  LockOpen: wrapIcon(LockOpen),
  Trash: wrapIcon(TrashBin),
  Pencil: wrapIcon(Pencil),
  PencilToSquare: wrapIcon(PencilToSquare),
  Copy: wrapIcon(Copy),
  Scissors: wrapIcon(Scissors),
  Download: wrapIcon(ArrowDownToLine),
  Upload: wrapIcon(ArrowUpFromLine),
  Refresh: wrapIcon(ArrowsRotateRight),
  Undo: wrapIcon(ArrowRotateLeft),
  Redo: wrapIcon(ArrowRotateRight),
  Expand: wrapIcon(ArrowsExpand),
  Collapse: wrapIcon(ChevronsCollapseToLine),
  CollapseVertical: wrapIcon(ChevronsCollapseVertical),
  ExpandVertical: wrapIcon(ChevronsExpandVertical),
  ArrowLeft: wrapIcon(ArrowLeft),
  ArrowRight: wrapIcon(ArrowRight),
  ArrowUp: wrapIcon(ArrowUp),
  ArrowDown: wrapIcon(ArrowDown),
  Export: wrapIcon(ArrowRightFromSquare),
  Import: wrapIcon(ArrowRightToSquare),
  ExternalLink: wrapIcon(ArrowUpRightFromSquare),
  Check: wrapIcon(Check),
  CircleCheck: wrapIcon(CircleCheck),
  CircleExclamation: wrapIcon(CircleExclamation),
  CircleXmark: wrapIcon(CircleXmark),
  Xmark: wrapIcon(Xmark),
  ChevronDown: wrapIcon(ChevronDown),
  ChevronRight: wrapIcon(ChevronRight),
  ChevronUp: wrapIcon(ChevronUp),
  Tag: wrapIcon(Tag),
  Link: wrapIcon(Link),
  Heart: wrapIcon(Heart),
  Power: wrapIcon(Power),
  Info: wrapIcon(CircleInfo),
  Warning: wrapIcon(TriangleExclamation),
  ChartColumn: wrapIcon(ChartColumn),
  ChartLine: wrapIcon(ChartLine),
  Envelope: wrapIcon(Envelope),
  Key: wrapIcon(Key),
  Bug: wrapIcon(Bug),
  Plug: wrapIcon(PlugConnection),
  Puzzle: wrapIcon(Puzzle),
  ZoomIn: wrapIcon(MagnifierPlus),
  ZoomOut: wrapIcon(MagnifierMinus),
  Minus: wrapIcon(Minus),
  Keyboard: wrapIcon(Keyboard),
  LinkSlash: wrapIcon(LinkSlash),
  Save: wrapIcon(FloppyDisk),
  PanelLeft: wrapIcon(LayoutSideContentLeft),
  PanelRight: wrapIcon(LayoutSideContentRight),
  Frame: wrapIcon(Frame),
  SkipBack: wrapIcon(BackwardStep),
  Medal: wrapIcon(Medal),
  ShieldAlert: wrapIcon(ShieldExclamation),
  SquarePlus: wrapIcon(SquarePlus),
  Pulse: wrapIcon(Pulse),
  BranchesRight: wrapIcon(BranchesRight),
  FaceRobot: wrapIcon(FaceRobot),
  TShirt: wrapIcon(TShirt),
  CopyPlus: wrapIcon(CopyPlus),
  Comment: wrapIcon(Comment),
  FolderArrowUpIn: wrapIcon(FolderArrowUpIn),
  LayoutGrid3: wrapIcon(LayoutCells),
  FlipHorizontal: wrapIcon(ArrowRightArrowLeft),
  ExpandHorizontal: wrapIcon(ArrowsExpandHorizontal),
  Minimize: wrapIcon(ChevronsCollapseUpRight),
  Maximize: wrapIcon(ChevronsExpandUpRight),
  SquareDashedCircle: wrapIcon(SquareDashedCircle),
  ScrollText: wrapIcon(SquareArticle),
  LogOut: wrapIcon(ArrowLeftFromLine),
  BookOpen: wrapIcon(BookOpen),
} as const;

export function PrismObjectIcon({
  kind,
  godotClassName,
  isSprite2d,
  isUi2d,
  ui2dKind,
  lightType,
  size = 13,
  className,
}: {
  kind: ObjectKind;
  godotClassName?: string;
  isSprite2d?: boolean;
  isUi2d?: boolean;
  ui2dKind?: Ui2DKind;
  lightType?: string;
  size?: number;
  className?: string;
}) {
  if (godotClassName === 'Outline3D' || godotClassName === 'Outline2D') {
    return <PrismIcons.Frame size={size} className={className} />;
  }
  if (isUi2d) {
    switch (ui2dKind) {
      case 'label':
      case 'line_edit':
        return <PrismIcons.Font size={size} className={className} />;
      case 'button':
        return <PrismIcons.Square size={size} className={className} />;
      case 'check_box':
        return <PrismIcons.SquareCheck size={size} className={className} />;
      case 'progress_bar':
      case 'slider':
        return <PrismIcons.SquareBars size={size} className={className} />;
      case 'texture_rect':
        return <PrismIcons.Picture size={size} className={className} />;
      case 'color_rect':
        return <PrismIcons.Palette size={size} className={className} />;
      case 'panel':
      case 'margin':
        return <PrismIcons.SquareDashed size={size} className={className} />;
      case 'center':
        return <PrismIcons.Target size={size} className={className} />;
      case 'vbox':
        return <PrismIcons.LayoutRows size={size} className={className} />;
      case 'hbox':
        return <PrismIcons.LayoutColumns size={size} className={className} />;
      case 'grid':
        return <PrismIcons.LayoutCells size={size} className={className} />;
      default:
        return <PrismIcons.LayoutCells size={size} className={className} />;
    }
  }
  if (isSprite2d) return <PrismIcons.Picture size={size} className={className} />;
  switch (kind) {
    case 'mesh':
      return <PrismIcons.Cube size={size} className={className} />;
    case 'terrain':
      return <PrismIcons.Terrain size={size} className={className} />;
    case 'light':
      if (lightType === 'directional') return <PrismIcons.Sun size={size} className={className} />;
      if (lightType === 'spot') return <PrismIcons.Target size={size} className={className} />;
      if (lightType === 'area') return <PrismIcons.SquareDashed size={size} className={className} />;
      if (lightType === 'ambient') return <PrismIcons.Globe size={size} className={className} />;
      return <PrismIcons.Bulb size={size} className={className} />;
    case 'camera':
      return <PrismIcons.Camera size={size} className={className} />;
    case 'armature':
      return <PrismIcons.PersonRig size={size} className={className} />;
    case 'particles':
      return <PrismIcons.Flame size={size} className={className} />;
    case 'vfx':
      return <PrismIcons.Flame size={size} className={className} />;
    case 'cloth':
      return <PrismIcons.Layers3D size={size} className={className} />;
    case 'hair':
      return <PrismIcons.Brush size={size} className={className} />;
    case 'group':
      return <PrismIcons.Layers size={size} className={className} />;
    default:
      return <PrismIcons.Empty size={Math.max(10, size - 1)} className={className} />;
  }
}

export function PrismFileIcon({
  ext,
  name,
  size = 13,
  className,
}: {
  ext?: string;
  name?: string;
  size?: number;
  className?: string;
}) {
  if (name === 'Projeto.prism' || name === 'Projeto.orvia') {
    return <PrismIcons.Boxes3 size={size} className={className} />;
  }
  const e = (ext ?? (name && name.includes('.') ? `.${name.split('.').pop()}` : '')).toLowerCase();
  switch (e) {
    case '.pscene':
    case '.oscene':
    case '.tscn':
    case '.escn':
    case '.scn':
      return <PrismIcons.Layers3D size={size} className={className} />;
    case '.pmodel':
    case '.omodel':
    case '.glb':
    case '.gltf':
    case '.obj':
    case '.fbx':
    case '.stl':
    case '.dae':
      return <PrismIcons.Cube size={size} className={className} />;
    case '.psprite':
    case '.osprite':
      return <PrismIcons.Picture size={size} className={className} />;
    case '.pmat':
    case '.omat':
    case '.tres':
    case '.res':
      return <PrismIcons.Palette size={size} className={className} />;
    case '.pvfx':
    case '.ovfx':
      return <PrismIcons.Flame size={size} className={className} />;
    case '.pbp':
    case '.obp':
      return <PrismIcons.NodesRight size={size} className={className} />;
    case '.ps':
      return <PrismIcons.FileCode size={size} className={className} />;
    case '.ptex':
    case '.otex':
    case '.png':
    case '.jpg':
    case '.jpeg':
    case '.webp':
    case '.gif':
    case '.svg':
    case '.hdr':
    case '.exr':
    case '.tga':
      return <PrismIcons.Picture size={size} className={className} />;
    case '.paudio':
    case '.oaudio':
    case '.mp3':
    case '.wav':
    case '.ogg':
    case '.flac':
      return <PrismIcons.Music size={size} className={className} />;
    case '.mp4':
    case '.webm':
    case '.mov':
      return <PrismIcons.Filmstrip size={size} className={className} />;
    case '.panim':
    case '.oanim':
    case '.anim':
      return <PrismIcons.Clock size={size} className={className} />;
    case '.json':
    case '.cfg':
    case '.toml':
    case '.yaml':
    case '.yml':
      return <PrismIcons.SquareBrackets size={size} className={className} />;
    case '.zip':
    case '.tar':
    case '.gz':
    case '.7z':
      return <PrismIcons.Archive size={size} className={className} />;
    case '.js':
    case '.mjs':
    case '.ts':
    case '.tsx':
    case '.jsx':
    case '.gd':
    case '.cs':
    case '.ps':
    case '.py':
      return <PrismIcons.FileCode size={size} className={className} />;
    case '.gdshader':
    case '.shader':
    case '.glsl':
    case '.frag':
    case '.vert':
    case '.wgsl':
      return <PrismIcons.Droplet size={size} className={className} />;
    case '.txt':
    case '.md':
      return <PrismIcons.FileText size={size} className={className} />;
    default:
      return <PrismIcons.File size={size} className={className} />;
  }
}
