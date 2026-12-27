import { BadRequestException, CanActivate, ExecutionContext, Injectable } from '@nestjs/common';

/** How deep a JSON body may nest. Real requests are two or three levels; this leaves room and stops stack-busting input. */
export const MAX_BODY_DEPTH = 12;

/**
 * Turns away a JSON body nested too deeply, before the validation pipe walks it. The pipe (class-transformer) recurses, so a body of a
 * few thousand `[` characters that fits under the size limit would overflow the stack and surface as a 500. Walks without recursion.
 */
@Injectable()
export class BodyShapeGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const body = ctx.switchToHttp().getRequest<{ body?: unknown }>().body;
    if (body && typeof body === 'object' && depthExceeds(body, MAX_BODY_DEPTH)) throw new BadRequestException({ reason: 'validation' });
    return true;
  }
}

export function depthExceeds(root: object, max: number): boolean {
  const stack: [object, number][] = [[root, 1]];
  while (stack.length) {
    const [node, depth] = stack.pop()!;
    if (depth > max) return true;
    for (const child of Object.values(node)) {
      if (child && typeof child === 'object') stack.push([child, depth + 1]);
    }
  }
  return false;
}
