import { NextFunction, Request, Response } from 'express';
import { ZodError, ZodSchema } from 'zod';
import { ValidationError } from '../shared/errors';

interface ValidationTarget {
  body?: ZodSchema;
  query?: ZodSchema;
  params?: ZodSchema;
}

function formatZodError(error: ZodError) {
  return error.issues.map((issue) => ({
    field: issue.path.join('.'),
    message: issue.message,
  }));
}

export function validate(target: ValidationTarget) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (target.params) {
        req.params = target.params.parse(req.params) as Request['params'];
      }
      if (target.query) {
        const parsedQuery = target.query.parse(req.query);
        resSetValidatedQuery(req, parsedQuery);
      }
      if (target.body) {
        req.body = target.body.parse(req.body);
      }
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        next(new ValidationError('Invalid request data', formatZodError(error)));
        return;
      }
      next(error);
    }
  };
}

// Express 5 makes req.query a getter, so attach parsed values safely on req.validatedQuery
declare global {
  namespace Express {
    interface Request {
      validatedQuery?: Record<string, unknown>;
    }
  }
}

function resSetValidatedQuery(req: Request, parsed: unknown): void {
  if (parsed && typeof parsed === 'object') {
    req.validatedQuery = parsed as Record<string, unknown>;
  }
}
