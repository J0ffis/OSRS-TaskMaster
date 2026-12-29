package com.osrstaskmaster;

import javax.inject.Inject;
import javax.inject.Named;
import javax.inject.Singleton;
import net.runelite.client.config.ConfigManager;

/**
 * Where uploads go and whether they happen: the plugin settings, plus a test run's overrides.
 *
 * <p>"Local-TaskMaster Testing.bat" starts RuneLite for that run only (see build.gradle's run task) with
 * the local test service and website and Automatic upload on, without changing saved settings, so
 * a normal RuneLite never uploads to the test service and the test never uploads to the live one.
 * The overrides are only read in developer mode (gradlew run passes --developer-mode), so a
 * normal RuneLite never takes an upload address from outside this plugin: the address is fixed.
 */
@Singleton
class UploadSettings
{
	@Inject private TaskMasterConfig config;
	@Inject private ConfigManager configManager;
	@Inject @Named("developerMode") private boolean developerMode;

	private String launchUploadServer = "";
	private String launchWebsite = "";
	/** On for a test run until the tester switches Automatic upload off or deletes their data. */
	private volatile boolean launchUpload;

	/** Read the test run's overrides (developer mode only). Called when the plugin starts. */
	void start()
	{
		launchUploadServer = developerMode ? System.getProperty("osrstaskmaster.uploadServer", "").trim() : "";
		launchWebsite = developerMode ? System.getProperty("osrstaskmaster.website", "").trim() : "";
		launchUpload = !launchUploadServer.isEmpty();
	}

	/** The upload service's address, without a trailing slash. */
	String serverUrl()
	{
		// Fixed address; only developer mode (Local-TaskMaster Testing.bat) can point it elsewhere.
		String server = launchUploadServer.isEmpty() ? TaskMasterConfig.DEFAULT_UPLOAD_SERVER : launchUploadServer;
		return server.trim().replaceAll("/+$", "");
	}

	/** The website to open and link to. Fixed: only developer mode can point it elsewhere. */
	String websiteUrl()
	{
		return launchWebsite.isEmpty() ? TaskMasterConfig.DEFAULT_WEBSITE : launchWebsite;
	}

	/** Automatic upload: switched on in settings, or for this run by Local-TaskMaster Testing.bat. */
	boolean autoUpload()
	{
		return config.autoUpload() || launchUpload;
	}

	/**
	 * Whether the panel's Sync button exists. Only in developer mode (the two launchers, which are
	 * the owner's and the testers'): a normal RuneLite uploads on its own schedule and can't force
	 * extra requests on the service.
	 */
	boolean manualSyncAllowed()
	{
		return developerMode;
	}

	/** Switch Automatic upload off in the plugin's settings (deleting uploaded data does this). */
	void switchOffAutoUpload()
	{
		configManager.setConfiguration(TaskMasterConfig.GROUP, "autoUpload", false);
	}

	/** Switch Join the hiscores off in the plugin's settings (deleting uploaded data does this). */
	void switchOffHiscore()
	{
		configManager.setConfiguration(TaskMasterConfig.GROUP, "hiscore", false);
	}

	/** The tester switched Automatic upload in settings, or deleted their data: their choice wins from now on. */
	void endTestUpload()
	{
		launchUpload = false;
	}
}
