export function initialsOf(displayName: string): string {
  return displayName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
    .toUpperCase();
}

/**
 * Circular initials avatar for the user.
 * An empty `alt` marks it decorative, so screen readers skip the initials.
 */
export function UserAvatar({
  displayName,
  alt,
  className,
}: {
  displayName: string;
  alt: string;
  className: string;
}) {
  return (
    <span
      role={alt ? "img" : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt === "" || undefined}
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full ${className}`}
    >
      {initialsOf(displayName)}
    </span>
  );
}
