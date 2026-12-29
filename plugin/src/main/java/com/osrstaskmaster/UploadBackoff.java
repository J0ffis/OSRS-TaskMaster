package com.osrstaskmaster;

/**
 * How long to leave the upload service alone after it fails: the wait doubles with each failure in
 * a row (1, 2, 4 ... up to 30 minutes), with some random spread so players whose uploads failed
 * together don't all come back together, and a longer wait if the server asked for one. One success
 * clears it. Without this, every player retried every few minutes through an outage or while the
 * service was over its daily allowance, which is when it can least take it. Client thread only.
 */
final class UploadBackoff
{
	static final long BASE_MS = 60_000L;
	static final long MAX_MS = 30 * 60_000L;

	private int failures;
	private long blockedUntil;

	/** Whether a request must wait: the last ones failed and the wait isn't over. */
	boolean blocked(long now)
	{
		return failures > 0 && now < blockedUntil;
	}

	/** Failures in a row so far. */
	int failures()
	{
		return failures;
	}

	/** Milliseconds left to wait (0 when none). */
	long remaining(long now)
	{
		return blocked(now) ? blockedUntil - now : 0;
	}

	/**
	 * A request failed. {@code spread} is a random number from 0 to 1; {@code serverWaitMs} is what
	 * the server asked for (0 if nothing). Returns the wait chosen.
	 */
	long failed(long now, double spread, long serverWaitMs)
	{
		failures = Math.min(failures + 1, 30);
		long wait = Math.min(MAX_MS, BASE_MS << Math.min(failures - 1, 10));
		wait = (long) (wait * (0.75 + 0.5 * spread));
		wait = Math.max(wait, Math.min(serverWaitMs, MAX_MS));
		blockedUntil = now + wait;
		return wait;
	}

	/** The server said exactly how long to stay away (nothing is wrong with it): wait that long, however long it is. */
	void waitFor(long now, long waitMs)
	{
		failures = Math.max(1, failures);
		blockedUntil = now + waitMs;
	}

	/** A request got through. Returns whether the service had been failing before this. */
	boolean succeeded()
	{
		boolean was = failures > 0;
		failures = 0;
		blockedUntil = 0;
		return was;
	}
}
