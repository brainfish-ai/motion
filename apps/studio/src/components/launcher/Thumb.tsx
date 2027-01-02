import { Icon } from "../Icon";

export function Thumb({ src }: { src: string | undefined }) {
  return <span className="thumb">{src ? <img src={src} alt="" /> : <Icon name="cube" size="lg" />}</span>;
}
