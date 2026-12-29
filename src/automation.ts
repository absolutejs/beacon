export const INDEXER_PRODUCT_TOKEN =
  /(?:^|[\s;(])(?:meta-webindexer|querit-searchbot)(?=[/\s;)]|$)/iu;
const AUTOMATED_BROWSER_USER_AGENT =
  /(?:\b(?:adsbot|bingbot|crawler|googlebot|headlesschrome|lighthouse|pagespeed|spider)\b|\b(?:bot|crawl|spider)\/)/iu;

export const automatedUserAgent = (agent: string) =>
  INDEXER_PRODUCT_TOKEN.test(agent) || AUTOMATED_BROWSER_USER_AGENT.test(agent);
