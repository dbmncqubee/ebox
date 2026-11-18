import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { getAvatarLetter } from '@/lib/user-name'
import { cn } from '@/lib/utils'

/**
 * Круглое фото пользователя; если фото нет — первая буква имени.
 * className — размер кружка (по умолчанию 32px), fallbackClassName — размер буквы.
 */
export function UserAvatar({ user, className, fallbackClassName }) {
  return (
    <Avatar className={className}>
      {user?.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" className="object-cover" />}
      <AvatarFallback
        className={cn(
          'bg-sidebar-primary font-medium text-sidebar-primary-foreground',
          fallbackClassName
        )}
      >
        {getAvatarLetter(user)}
      </AvatarFallback>
    </Avatar>
  )
}
