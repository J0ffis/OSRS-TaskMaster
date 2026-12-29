package com.osrstaskmaster;

/**
 * What the upload code needs from the panel: a status line, the suggestions it fetched, a goal
 * it added, and which upload parts to show. The panel implements it; tests use a recording
 * stand-in, so the upload and account code can run without any Swing.
 */
interface UploadView
{
	void setStatus(String text, boolean ok);

	/** New picks from the service; null means the website hasn't saved any yet. */
	void setPicks(Picks picks, long picksAt);

	/** A suggestion was added to your goals (or already was one). */
	void goalAdded(String pickId);

	void setUploadEnabled(boolean on, boolean hasKey);

	/** Ask whether to reset the links too, now that the profile isn't public any more. Does nothing without a yes. */
	void offerReset();

	/** The hiscores line: shown while joined, with your score (null: none has come back yet). */
	void setHiscore(boolean joined, String line);
}
