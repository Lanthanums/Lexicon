import type { IconComponent, IconProps } from 'reicon-react'
import BaseAlertTriangle from 'reicon-react/icons/AlertTriangle'
import BaseArrowRight from 'reicon-react/icons/ArrowRight'
import BaseBan from 'reicon-react/icons/Ban'
import BaseBookOpen from 'reicon-react/icons/BookOpen'
import BaseBookmarkCheck from 'reicon-react/icons/BookmarkCheck'
import BaseCalendarDate from 'reicon-react/icons/CalendarDate'
import BaseCalendarDays from 'reicon-react/icons/CalendarDays'
import BaseChartPie from 'reicon-react/icons/ChartPie'
import BaseCheck from 'reicon-react/icons/Check'
import BaseCheckCircle from 'reicon-react/icons/CheckCircle'
import BaseCheckSquare from 'reicon-react/icons/CheckSquare'
import BaseChecklist from 'reicon-react/icons/Checklist'
import BaseChevronDown from 'reicon-react/icons/ChevronDown'
import BaseChevronLeft from 'reicon-react/icons/ChevronLeft'
import BaseChevronUp from 'reicon-react/icons/ChevronUp'
import BaseCloseCircle from 'reicon-react/icons/CloseCircle'
import BaseCrosshairs from 'reicon-react/icons/Crosshairs'
import BaseDatabase from 'reicon-react/icons/Database'
import BaseDownload from 'reicon-react/icons/Download'
import BaseEdit from 'reicon-react/icons/Edit'
import BaseFolderOpen from 'reicon-react/icons/FolderOpen'
import BaseGrid from 'reicon-react/icons/Grid'
import BaseHelpCircle from 'reicon-react/icons/HelpCircle'
import BaseInfoCircle from 'reicon-react/icons/InfoCircle'
import BaseLayers from 'reicon-react/icons/Layers'
import BaseLibrary from 'reicon-react/icons/Library'
import BaseLightbulb from 'reicon-react/icons/Lightbulb'
import BaseLink2 from 'reicon-react/icons/Link2'
import BaseLinkBroken from 'reicon-react/icons/LinkBroken'
import BaseList from 'reicon-react/icons/List'
import BaseLoader from 'reicon-react/icons/Loader'
import BaseMenu from 'reicon-react/icons/Menu'
import BaseMinus from 'reicon-react/icons/Minus'
import BaseMinusCircle from 'reicon-react/icons/MinusCircle'
import BaseMonitor from 'reicon-react/icons/Monitor'
import BaseMoon from 'reicon-react/icons/Moon'
import BaseMoreH from 'reicon-react/icons/MoreH'
import BasePlus from 'reicon-react/icons/Plus'
import BaseRefresh from 'reicon-react/icons/Refresh'
import BaseRotateLeft from 'reicon-react/icons/RotateLeft'
import BaseSearch from 'reicon-react/icons/Search'
import BaseSettings from 'reicon-react/icons/Settings'
import BaseSettings2 from 'reicon-react/icons/Settings2'
import BaseShieldAlert from 'reicon-react/icons/ShieldAlert'
import BaseSliderHorizontal from 'reicon-react/icons/SliderHorizontal'
import BaseSun from 'reicon-react/icons/Sun'
import BaseTrash2 from 'reicon-react/icons/Trash2'
import BaseUpload from 'reicon-react/icons/Upload'
import BaseX from 'reicon-react/icons/X'

// The 24-unit artwork occupies 18px of the 32-unit viewBox.
// Both expanded paths and stroked icons scale by 3/4, including stroke width.
function framed(Icon: IconComponent) {
  return function FramedIcon(props: IconProps) {
    return <Icon aria-hidden="true" {...props} size={24} viewBox="-4 -4 32 32" strokeWidth={2} />
  }
}

export const ArrowRight = framed(BaseArrowRight)
export const Ban = framed(BaseBan)
export const BookOpen = framed(BaseBookOpen)
export const BookmarkCheck = framed(BaseBookmarkCheck)
export const CalendarClock = framed(BaseCalendarDate)
export const CalendarDays = framed(BaseCalendarDays)
export const ChartPie = framed(BaseChartPie)
export const Check = framed(BaseCheck)
export const CheckIcon = framed(BaseCheck)
export const ChevronDown = framed(BaseChevronDown)
export const ChevronDownIcon = framed(BaseChevronDown)
export const ChevronLeft = framed(BaseChevronLeft)
export const ChevronUpIcon = framed(BaseChevronUp)
export const CircleCheckIcon = framed(BaseCheckCircle)
export const CircleHelp = framed(BaseHelpCircle)
export const Minus = framed(BaseMinus)
export const CircleMinus = framed(BaseMinusCircle)
export const Crosshair = framed(BaseCrosshairs)
export const Database = framed(BaseDatabase)
export const Download = framed(BaseDownload)
export const FolderOpen = framed(BaseFolderOpen)
export const HelpCircle = framed(BaseHelpCircle)
export const InfoIcon = framed(BaseInfoCircle)
export const Layers3 = framed(BaseLayers)
export const LayoutGrid = framed(BaseGrid)
export const LibraryBig = framed(BaseLibrary)
export const Lightbulb = framed(BaseLightbulb)
export const Link2 = framed(BaseLink2)
export const List = framed(BaseList)
export const Loader2Icon = framed(BaseLoader)
export const Menu = framed(BaseMenu)
export const Monitor = framed(BaseMonitor)
export const Moon = framed(BaseMoon)
export const MoreH = framed(BaseMoreH)
export const OctagonXIcon = framed(BaseCloseCircle)
export const Pencil = framed(BaseEdit)
export const Plus = framed(BasePlus)
export const Refresh = framed(BaseRefresh)
export const RotateCcw = framed(BaseRotateLeft)
export const RotateCw = framed(BaseRefresh)
export const Search = framed(BaseSearch)
export const Settings = framed(BaseSettings)
export const Settings2 = framed(BaseSettings2)
export const ShieldAlert = framed(BaseShieldAlert)
export const SlidersHorizontal = framed(BaseSliderHorizontal)
export const SpellCheck2 = framed(BaseChecklist)
export const SquareCheckBig = framed(BaseCheckSquare)
export const Sun = framed(BaseSun)
export const Trash2 = framed(BaseTrash2)
export const TriangleAlertIcon = framed(BaseAlertTriangle)
export const Unlink = framed(BaseLinkBroken)
export const Upload = framed(BaseUpload)
export const X = framed(BaseX)
export const XIcon = framed(BaseX)
