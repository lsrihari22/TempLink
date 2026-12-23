import type { NextFunction, Request, Response } from 'express';
import { sendError } from '../utils/http.js';

const PREVIEW_BOTS =
  /WhatsApp\/|facebookexternalhit|facebookcatalog|Facebot|meta-externalagent|meta-externalfetcher|Slackbot|Slack-ImgProxy|Twitterbot|TelegramBot|Discordbot|LinkedInBot|SkypeUriPreview|redditbot|Pinterestbot|Mastodon\/|Embedly|Iframely|vkShare|Googlebot|Google-PageRenderer|bingbot|BingPreview|Applebot|DuckDuckBot|YandexBot|Baiduspider/i;

export function isLinkPreviewBot(userAgent: string | undefined): boolean {
  return userAgent !== undefined && PREVIEW_BOTS.test(userAgent);
}

export function refuseLinkPreviews(req: Request, res: Response, next: NextFunction) {
  if (isLinkPreviewBot(req.get('user-agent'))) {
    return sendError(res, 403, 'FORBIDDEN', 'Link previews cannot download files');
  }
  next();
}
