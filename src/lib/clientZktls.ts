import { PrimusZKTLS } from "@primuslabs/zktls-js-sdk";

export interface ClientAttestConfig {
  appId: string;
  templateId: string;
  userAddress: string;
  attMode?: "mpctls" | "proxytls";
  signRequest?: (requestJson: string) => Promise<string>;
}

/**
 * Browser-side Primus zkTLS helper for Gambit using `@primuslabs/zktls-js-sdk`.
 * Allows a player to attest their own Lichess session via the Primus Extension.
 */
export async function startLichessClientAttestation(config: ClientAttestConfig): Promise<unknown> {
  const primus = new PrimusZKTLS();
  await primus.init(config.appId);
  const request = primus.generateRequestParams(config.templateId, config.userAddress);
  if (typeof request.setAttMode === "function") {
    request.setAttMode({
      algorithmType: config.attMode ?? "mpctls",
      resultType: "plain",
    });
  }
  const requestJson = request.toJsonString();
  const signedRequest = config.signRequest ? await config.signRequest(requestJson) : requestJson;
  return primus.startAttestation(signedRequest);
}
