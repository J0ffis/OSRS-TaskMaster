package com.osrstaskmaster;

import java.awt.Toolkit;
import java.awt.datatransfer.StringSelection;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import javax.inject.Inject;
import javax.inject.Singleton;
import javax.swing.SwingUtilities;
import net.runelite.client.callback.ClientThread;
import net.runelite.client.util.LinkBrowser;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * What the player does with their uploaded account from the panel: open the website on their
 * link, copy the share link, add a suggestion as a goal, reset their links, delete their data.
 * Client thread, except replies (they reach the plugin's state through {@link UploadService}).
 */
@Singleton
class AccountActions
{
	@Inject private ClientThread clientThread;
	@Inject private OkHttpClient httpClient;
	@Inject private UploadSettings settings;
	@Inject private UploadKeyStore keys;
	@Inject private UploadApi api;
	@Inject private UploadService upload;

	private UploadView panel;

	void bind(UploadView panel)
	{
		this.panel = panel;
	}

	/**
	 * Make it a goal (right-click a row in Your next grinds): the service adds the goal the website
	 * saved with that suggestion, so it's exactly what the website's own button would add. Needs
	 * the edit token, which this plugin derives from the upload key like the owner's link does.
	 */
	void makeGoal(Picks.Pick pick)
	{
		String key = settings.autoUpload() ? keys.get(false) : null;
		if (key == null)
		{
			panel.setStatus("Turn on Automatic upload in the plugin settings and log in first.", false);
			return;
		}
		Request request;
		try
		{
			request = api.addGoal(key, pick.id);
		}
		catch (IllegalArgumentException ex)
		{
			panel.setStatus("The upload server address isn't valid.", false);
			return;
		}
		panel.setStatus("Adding goal...", true);
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				panel.setStatus("Couldn't reach the upload server (" + settings.serverUrl() + "), so the goal wasn't added.", false);
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				try (Response r = response)
				{
					Map<?, ?> reply = api.parse(r.body() == null ? "" : r.body().string());
					if (r.isSuccessful())
					{
						boolean added = Boolean.TRUE.equals(reply.get("added"));
						panel.goalAdded(pick.id);
						panel.setStatus((added ? "New goal: " : "Already a goal: ") + pick.title
							+ (added ? ". It shows on the website next time it loads." : "."), true);
					}
					else
					{
						Object err = reply.get("error");
						panel.setStatus("Couldn't add the goal: " + (err instanceof String ? err : "server error " + r.code()), false);
					}
				}
				catch (IOException ex)
				{
					panel.setStatus("Couldn't add the goal: the server's reply didn't arrive.", false);
				}
			}
		});
	}

	/**
	 * The panel's "Join the hiscores" tick box: remembered for this account, and sent straight away
	 * so the name goes up (or comes off) now. Client thread.
	 */
	void setHiscore(boolean join)
	{
		String profileKey = keys.profileKey();
		if (!settings.autoUpload() || profileKey == null)
		{
			panel.setStatus("Turn on Automatic upload in the plugin settings and log in first.", false);
			showUploadMode(); // puts the tick box back
			return;
		}
		keys.setHiscore(profileKey, join);
		panel.setHiscore(join, null);
		// Due even if it can't go out this moment (still logging in, or an upload on its way).
		upload.changed();
		upload.syncPicks();
	}

	/** Copy share link: a read-only link to your uploaded profile. */
	void copyShareLink()
	{
		String key = keys.get(false);
		if (!settings.autoUpload() || key == null)
		{
			panel.setStatus("Turn on Automatic upload in the plugin settings and log in first.", false);
			return;
		}
		String link = settings.websiteUrl() + "#id=" + UploadKeys.deriveId(key);
		SwingUtilities.invokeLater(() ->
		{
			try
			{
				copyToClipboard(link);
				panel.setStatus("Share link copied. Anyone with it can view your suggestions, but not change your goals.", true);
			}
			catch (IllegalStateException ex)
			{
				// Another program has the clipboard open for a moment.
				panel.setStatus("Couldn't use the clipboard, so the link wasn't copied. Try Copy share link again.", false);
			}
		});
	}

	/** Put text on the system clipboard; throws IllegalStateException while another program holds it (a seam for tests). */
	void copyToClipboard(String text)
	{
		Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(text), null);
	}

	/**
	 * Reset my links: the server moves the profile, goals and picks to a new key, so every old
	 * link stops working (how a leaked owner link is revoked). The new key is only kept once the
	 * server has confirmed. Uploads wait meanwhile, so none can recreate the old profile.
	 */
	void resetLinks()
	{
		String oldKey = keys.get(false);
		if (!settings.autoUpload() || oldKey == null)
		{
			panel.setStatus("Nothing has been uploaded for this account, so there are no links to reset.", true);
			return;
		}
		if (upload.busy())
		{
			panel.setStatus("An upload is in progress. Try Reset my links again in a moment.", false);
			return;
		}
		String newKey = UploadKeyStore.newKey();
		Request request;
		try
		{
			request = api.rotate(oldKey, newKey);
		}
		catch (IllegalArgumentException ex)
		{
			panel.setStatus("The upload server address isn't valid.", false);
			return;
		}
		// The key is written for this account even if the player logs out or switches account
		// before the reply comes.
		String profileKey = keys.profileKey();
		upload.lock();
		panel.setStatus("Resetting your links...", true);
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				upload.unlock();
				panel.setStatus("Couldn't reach the upload server, so your links weren't changed. Try again later.", false);
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				boolean reset = false;
				try (Response r = response)
				{
					if (r.isSuccessful() || r.code() == 404)
					{
						// 404: nothing on the server yet, so a new key alone gives new links. Kept
						// before uploads can start again, so none goes out under the old key.
						keys.set(profileKey, newKey);
						reset = true;
						panel.setStatus("Your links were reset. Old links no longer work; use Open website and Copy share link for the new ones.", true);
					}
					else
					{
						panel.setStatus("The server couldn't reset your links (error " + r.code() + "). Nothing was changed.", false);
					}
				}
				finally
				{
					upload.unlock();
				}
				if (reset)
				{
					clientThread.invokeLater(upload::fetchPicks);
				}
			}
		});
	}

	/** Delete uploaded data: removes it from the server, turns uploads off and retires the key. */
	void deleteUploadedData()
	{
		String key = keys.get(false);
		if (key == null)
		{
			panel.setStatus("Nothing has been uploaded for this account.", true);
			return;
		}
		Request request;
		try
		{
			request = api.delete(key);
		}
		catch (IllegalArgumentException ex)
		{
			panel.setStatus("The upload server address isn't valid.", false);
			return;
		}
		// An upload still on its way could arrive after the delete and recreate the profile under a
		// key this plugin is about to forget (so it could never be deleted from here). Wait for it,
		// and hold new uploads back until the delete is done.
		if (upload.busy())
		{
			panel.setStatus("An upload is in progress. Try Delete uploaded data again in a moment.", false);
			return;
		}
		String profileKey = keys.profileKey();
		upload.lock();
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				upload.unlock();
				panel.setStatus("Couldn't reach the upload server, so nothing was deleted. Try again later.", false);
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				try
				{
					response.close();
					if (!response.isSuccessful())
					{
						panel.setStatus("The server couldn't delete your data (error " + response.code() + "). Try again later.", false);
						return;
					}
					// A new key next time means old links stop working, even if uploads are switched back on.
					settings.endTestUpload();
					settings.switchOffAutoUpload();
					keys.set(profileKey, null);
					// Switching uploads back on later mustn't put the name on the hiscores again.
					keys.setHiscore(profileKey, false);
					// Straight to the panel and the alerts: the setting may not have changed (a test
					// run has it off already), so no ConfigChanged would do it.
					clientThread.invokeLater(() ->
					{
						upload.forgetUploadedState();
						showUploadMode(); // the key is gone, so Delete my uploaded data goes too
					});
					panel.setStatus("Your uploaded profile and goals were deleted, and Automatic upload is off.", true);
				}
				finally
				{
					// Only now: uploads are off and the key is gone, so none can recreate the profile.
					upload.unlock();
				}
			}
		});
	}

	/** Open website: with Automatic upload on, opens your own live profile (with goal editing). */
	void openWebsite()
	{
		openWebsiteOn(null);
	}

	/** Open the website, on one suggestion if given (a row in the panel's list). */
	void openWebsiteOn(String pickId)
	{
		String site = settings.websiteUrl();
		String key = settings.autoUpload() ? keys.get(false) : null;
		if (key == null)
		{
			browse(site);
			return;
		}
		// Everything after # stays in the browser: it's never sent to the website's host.
		String link = site + "#id=" + UploadKeys.deriveId(key) + "&edit=" + UploadKeys.deriveEditToken(key);
		if (pickId != null)
		{
			link += "&focus=" + URLEncoder.encode(pickId, StandardCharsets.UTF_8).replace("+", "%20");
		}
		browse(link);
	}

	/** Open an address in the player's browser (a seam: tests record it instead). */
	void browse(String url)
	{
		LinkBrowser.browse(url);
	}

	/**
	 * The panel's upload parts: its upload buttons, list and help while Automatic upload is on,
	 * and Delete my uploaded data whenever this account has an upload key, so data uploaded
	 * before upload was switched off can still be deleted. Players who never used it don't see it.
	 */
	void showUploadMode()
	{
		panel.setUploadEnabled(settings.autoUpload(), keys.get(false) != null);
		panel.setHiscore(keys.hiscore(keys.profileKey()), null);
	}
}
