/* eslint-disable react-refresh/only-export-components */
import { forwardRef } from 'react'

import { cn } from '@/lib/utils'

/*
 * Значки EBox — Google Material Symbols Rounded (DESIGN.md, «Значки»; рішення власника 2026-11-19: «иконки от гугл
 * закругленные все полностью»). Шрифт лежить у програмі (пакет material-symbols) — працює без інтернету.
 * Кожен значок — <svg> з одним символом шрифту всередині: розмір і колір задаються як і раніше (класи size-*,
 * [&_svg]:size-*, currentColor), тож сторінки не переписуються. Вибраний пункт (aria-current, data-state=active,
 * .ms-on) — залитий значок (FILL 1), решта — контурні. Імена експортів — ті, що були в коді (як у lucide).
 */
function icon(symbol, displayName) {
  const Icon = forwardRef(function Icon({ className, size, strokeWidth: _strokeWidth, absoluteStrokeWidth: _abs, ...props }, ref) {
    const labelled = props['aria-label'] || props['aria-labelledby']
    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        width={size ?? 24}
        height={size ?? 24}
        fill="currentColor"
        aria-hidden={labelled ? undefined : true}
        role={labelled ? 'img' : undefined}
        focusable="false"
        className={cn('ms-icon', className)}
        {...props}
      >
        <text x="12" y="12" textAnchor="middle" dominantBaseline="central">
          {symbol}
        </text>
      </svg>
    )
  })
  Icon.displayName = displayName
  return Icon
}

const MAP = {
  AArrowDown: 'text_decrease',
  AArrowUp: 'text_increase',
  AlertCircle: 'error',
  AlignCenter: 'format_align_center',
  AlignCenterHorizontal: 'align_horizontal_center',
  AlignCenterVertical: 'align_vertical_center',
  AlignEndHorizontal: 'align_vertical_bottom',
  AlignEndVertical: 'align_horizontal_right',
  AlignLeft: 'format_align_left',
  AlignRight: 'format_align_right',
  AlignStartHorizontal: 'align_vertical_top',
  AlignStartVertical: 'align_horizontal_left',
  Archive: 'archive',
  ArchiveRestore: 'unarchive',
  ArrowDown: 'arrow_downward',
  ArrowDownToLine: 'vertical_align_bottom',
  ArrowLeft: 'arrow_back',
  ArrowLeftRight: 'sync_alt',
  ArrowUp: 'arrow_upward',
  ArrowUpDown: 'swap_vert',
  ArrowUpFromLine: 'vertical_align_top',
  AudioLines: 'graphic_eq',
  BadgePercent: 'percent',
  Banknote: 'payments',
  BarChart3: 'bar_chart',
  Barcode: 'barcode',
  Bell: 'notifications',
  Binary: 'data_array',
  Bitcoin: 'currency_bitcoin',
  Bold: 'format_bold',
  Building2: 'domain',
  CalendarClock: 'calendar_clock',
  CalendarDays: 'calendar_month',
  CameraOff: 'no_photography',
  CaseSensitive: 'match_case',
  Check: 'check',
  CheckCircle2: 'check_circle',
  ChevronDown: 'expand_more',
  ChevronLeft: 'chevron_left',
  ChevronRight: 'chevron_right',
  ChevronUp: 'expand_less',
  ChevronsUpDown: 'unfold_more',
  CircleAlert: 'error',
  CircleCheck: 'check_circle',
  CircleDollarSign: 'paid',
  CircleHelp: 'help',
  CircleX: 'cancel',
  ClipboardCheck: 'assignment_turned_in',
  ClipboardList: 'assignment',
  Clock: 'schedule',
  Cloud: 'cloud',
  CloudOff: 'cloud_off',
  Coins: 'toll',
  Copy: 'content_copy',
  CopyPlus: 'library_add',
  CreditCard: 'credit_card',
  Download: 'download',
  Eye: 'visibility',
  EyeOff: 'visibility_off',
  FileDown: 'file_save',
  FileKey: 'key',
  FilePlus2: 'note_add',
  FileSpreadsheet: 'table_view',
  FileText: 'description',
  FileUp: 'upload_file',
  FlaskConical: 'science',
  Folder: 'folder',
  FolderTree: 'account_tree',
  Gift: 'redeem',
  Grid3x3: 'grid_on',
  Hash: 'tag',
  History: 'history',
  House: 'home',
  ImageIcon: 'image',
  ImagePlus: 'add_photo_alternate',
  Inbox: 'inbox',
  Info: 'info',
  KeyRound: 'key',
  Landmark: 'account_balance',
  LayoutGrid: 'grid_view',
  Link2: 'link',
  ListOrdered: 'format_list_numbered',
  Loader2: 'progress_activity',
  Lock: 'lock',
  LockOpen: 'lock_open',
  LogOut: 'logout',
  Mail: 'mail',
  Menu: 'menu',
  MessageCircle: 'chat_bubble',
  MessageSquareText: 'sms',
  Minus: 'remove',
  Monitor: 'desktop_windows',
  MonitorCog: 'display_settings',
  MonitorUp: 'present_to_all',
  Moon: 'dark_mode',
  MoreHorizontal: 'more_horiz',
  Network: 'lan',
  Package: 'inventory_2',
  PackageMinus: 'indeterminate_check_box',
  PackageOpen: 'package_2',
  PackagePlus: 'add_box',
  Palette: 'palette',
  Pause: 'pause',
  PauseCircle: 'pause_circle',
  Pencil: 'edit',
  Play: 'play_arrow',
  Plus: 'add',
  Power: 'power_settings_new',
  Printer: 'print',
  QrCode: 'qr_code_2',
  Receipt: 'receipt_long',
  ReceiptText: 'receipt',
  Redo2: 'redo',
  RefreshCw: 'refresh',
  RotateCcw: 'rotate_left',
  RotateCw: 'rotate_right',
  Rows3: 'table_rows',
  Ruler: 'straighten',
  Save: 'save',
  Scan: 'crop_free',
  ScanBarcode: 'barcode_scanner',
  ScanLine: 'document_scanner',
  ScanSearch: 'qr_code_scanner',
  Search: 'search',
  Send: 'send',
  Settings: 'settings',
  Settings2: 'tune',
  Share2: 'share',
  ShieldAlert: 'gpp_maybe',
  ShieldCheck: 'verified_user',
  ShoppingCart: 'shopping_cart',
  Sigma: 'functions',
  Smartphone: 'smartphone',
  Square: 'check_box_outline_blank',
  Star: 'star',
  Store: 'storefront',
  StretchHorizontal: 'view_agenda',
  Sun: 'light_mode',
  SunMoon: 'contrast',
  Tag: 'sell',
  Trash2: 'delete',
  TriangleAlert: 'warning',
  Truck: 'local_shipping',
  Type: 'text_fields',
  Undo2: 'undo',
  Upload: 'upload',
  Usb: 'usb',
  UserCheck: 'how_to_reg',
  UserCog: 'manage_accounts',
  UserMinus: 'person_remove',
  UserPlus: 'person_add',
  UserRound: 'person',
  Users: 'group',
  Volume2: 'volume_up',
  Wallet: 'account_balance_wallet',
  WandSparkles: 'auto_fix_high',
  Warehouse: 'warehouse',
  Wifi: 'wifi',
  WifiOff: 'wifi_off',
  WrapText: 'wrap_text',
  X: 'close',
  XIcon: 'close',
  ZoomIn: 'zoom_in',
  ZoomOut: 'zoom_out',
}

const I = Object.fromEntries(Object.entries(MAP).map(([name, symbol]) => [name, icon(symbol, name)]))

/** Будь-який символ Google за назвою (для нових місць): <Symbol name="point_of_sale" className="size-5" />. */
const byName = {}
export const Symbol = forwardRef(function Symbol({ name, ...props }, ref) {
  byName[name] ??= icon(name, 'Symbol')
  const C = byName[name]
  return <C ref={ref} {...props} />
})

export const {
  AArrowDown, AArrowUp, AlertCircle, AlignCenter, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical,
  AlignLeft, AlignRight, AlignStartHorizontal, AlignStartVertical, Archive, ArchiveRestore, ArrowDown, ArrowDownToLine, ArrowLeft,
  ArrowLeftRight, ArrowUp, ArrowUpDown, ArrowUpFromLine, AudioLines, BadgePercent, Banknote, BarChart3, Barcode, Bell, Binary, Bitcoin,
  Bold, Building2, CalendarClock, CalendarDays, CameraOff, CaseSensitive, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  ChevronUp, ChevronsUpDown, CircleAlert, CircleCheck, CircleDollarSign, CircleHelp, CircleX, ClipboardCheck, ClipboardList, Clock,
  Cloud, CloudOff, Coins, Copy, CopyPlus, CreditCard, Download, Eye, EyeOff, FileDown, FileKey, FilePlus2, FileSpreadsheet, FileText,
  FileUp, FlaskConical, Folder, FolderTree, Gift, Grid3x3, Hash, History, House, ImageIcon, ImagePlus, Inbox, Info, KeyRound, Landmark,
  LayoutGrid, Link2, ListOrdered, Loader2, Lock, LockOpen, LogOut, Mail, Menu, MessageCircle, MessageSquareText, Minus, Monitor,
  MonitorCog, MonitorUp, Moon, MoreHorizontal, Network, Package, PackageMinus, PackageOpen, PackagePlus, Palette, Pause, PauseCircle,
  Pencil, Play, Plus, Power, Printer, QrCode, Receipt, ReceiptText, Redo2, RefreshCw, RotateCcw, RotateCw, Rows3, Ruler, Save, Scan,
  ScanBarcode, ScanLine, ScanSearch, Search, Send, Settings, Settings2, Share2, ShieldAlert, ShieldCheck, ShoppingCart, Sigma,
  Smartphone, Square, Star, Store, StretchHorizontal, Sun, SunMoon, Tag, Trash2, TriangleAlert, Truck, Type, Undo2, Upload, Usb,
  UserCheck, UserCog, UserMinus, UserPlus, UserRound, Users, Volume2, Wallet, WandSparkles, Warehouse, Wifi, WifiOff, WrapText, X,
  XIcon, ZoomIn, ZoomOut,
} = I
