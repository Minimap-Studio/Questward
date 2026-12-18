import axios from "axios";
import { toast } from "react-hot-toast";
import { signInPath } from "@/libs/auth/safe-next";

declare module "axios" {
  interface AxiosRequestConfig {
    // Set when the caller shows the error itself.
    skipErrorToast?: boolean;
  }
}

// use this to interact with our own API (/app/api folder) from the front-end side
// See https://shipfa.st/docs/tutorials/api-call
const apiClient = axios.create({
  baseURL: "/api",
});

apiClient.interceptors.response.use(
  function (response) {
    return response.data;
  },
  function (error) {
    let message = "";

    if (error.response?.status === 401) {
      // User not auth, ask to re login
      message = "Please login";
      // Full page load to sign-in, which brings the user back here afterwards
      const { pathname, search } = window.location;
      window.location.assign(signInPath(pathname + search));
    } else if (error.response?.status === 403) {
      // User not authorized, must subscribe/purchase/pick a plan
      message = "Pick a plan to use this feature";
    } else {
      message =
        error?.response?.data?.error || error.message || error.toString();
    }

    error.message =
      typeof message === "string" ? message : JSON.stringify(message);

    console.error(error.message);

    // Automatically display errors to the user
    if (error.config?.skipErrorToast) {
      // The caller shows it
    } else if (error.message) {
      toast.error(error.message);
    } else {
      toast.error("something went wrong...");
    }
    return Promise.reject(error);
  }
);

export default apiClient;
