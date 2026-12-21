import logoForDark from "@/assets/logo-dark.png";
import logoForLight from "@/assets/logo.png";

/**
 * The shop's logo inside the shop app. The lettering is white in one file and
 * black in the other, so one file alone vanishes in the other theme. Both are
 * on the page and the theme tokens show exactly one (app-logo-for-* in
 * styles.css), so it is right before any script runs and follows his choice in
 * Account. Never import either logo file straight into an owner screen.
 */
export function ShopLogo({ className }: { className: string }) {
  return (
    <>
      <img
        src={logoForDark}
        alt="Top Elite Auto"
        width={1920}
        height={539}
        data-logo="for-dark"
        className={`app-logo-for-dark h-auto ${className}`}
      />
      <img
        src={logoForLight}
        alt="Top Elite Auto"
        width={1920}
        height={539}
        data-logo="for-light"
        className={`app-logo-for-light h-auto ${className}`}
      />
    </>
  );
}
