import { prepaintScript } from "@/components/amaze-ball/theme";

/**
 * Put first in the page: sets light or dark before the first frame, so a
 * player who chose dark never sees the page flash light while the game loads.
 */
export default function AmazeBallPrepaint() {
  return <script dangerouslySetInnerHTML={{ __html: prepaintScript }} />;
}
