declare module "react-native-http-bridge-refurbished" {
  interface HttpBridgeRequest {
    type?: string;
    url?: string;
    postBody?: string;
    requestId?: string;
  }

  interface HttpBridgeResponse {
    code: number;
    type: string;
    message: string;
  }

  interface HttpBridge {
    start(
      port: number,
      serviceName: string,
      handler: (request: HttpBridgeRequest) => void,
    ): void;
    stop(): void;
    respond(
      requestId: string,
      code: number,
      type: string,
      message: string,
    ): void;
  }

  const bridge: HttpBridge;
  export default bridge;
}
