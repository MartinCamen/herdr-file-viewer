import { View, div } from "gpui-kit";
import { props, shared, theme } from "herdr";
import { requestKey } from "./lib.js";

export default class FileViewer extends View {
  render() {
    const request = shared(requestKey(props()?.tab ?? ""));
    return div().size_full().p(12).text_color(theme().foreground).child(request ? `${request.file}:${request.line ?? ""} #${request.seq}` : "No file");
  }
}
