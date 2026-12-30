import api from "axiosInstance";
import { toast } from "react-toastify";

// The file name the server sent (Content-Disposition), else the title.
function fileNameFrom(headers, fallback) {
  const header = headers?.["content-disposition"] || "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      /* fall through */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1] : fallback;
}

/**
 * Downloads a purchased file. The server checks the purchase and picks the
 * file from the resource id; the browser never sees or sends a file name.
 * @param {{ id: string, title: string, kind?: "download" | "transcript" }} resource
 */
export async function downloadResource({ id, title, kind = "download" }) {
  try {
    const res = await api.get(`/content/${encodeURIComponent(id)}/${kind}`, {
      responseType: "blob",
    });
    const blob = new Blob([res.data], { type: res.headers["content-type"] });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = fileNameFrom(res.headers, title);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);
  } catch (err) {
    const status = err?.response?.status;
    if (status === 401) toast.error("Please log in to download this.");
    else if (status === 403) toast.error("This download is for customers who bought it.");
    else if (status === 404) toast.error("This file isn't available right now. Please contact us.");
    else toast.error("The download failed. Please try again.");
    console.error("Download failed:", err);
  }
}
