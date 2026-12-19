#if SIRI_PREVIEW && os(macOS) && arch(arm64) && compiler(>=6.4) && canImport(AppIntents, _version: 301.2.12.2)
import AppIntents
import Darwin
@available(macOS 27.3, *)
@AppIntent(.tool)
struct ShowSetupIntent: AppIntent {
    static let title: LocalizedStringResource = "Show Setup"
    static let description = IntentDescription("Bring the setup window forward without changing any settings.")
    static var supportedModes: IntentModes { .foreground }
    @MainActor func perform() async throws -> some IntentResult {
        try Task.checkCancellation()
        guard dw_siri_open_setup() == 1 else { throw Failure.unavailable }
        return .result()
    }
    enum Failure: LocalizedError {
        case unavailable
        var errorDescription: String? { "Open the installer and try again." }
    }
}

@available(macOS 27.3, *)
private enum CheckFailure: LocalizedError {
    case missing
    var errorDescription: String? { "Open the current installation. No matching status is available on this screen." }
}

@available(macOS 27.3, *)
@AppIntent(.tool)
struct ShowInstallerBlockerIntent: AppIntent {
    static let title: LocalizedStringResource = "Find the Setup Problem"
    static let description = IntentDescription("Focus the first reported error or provider follow-up on the current installation screen.")
    static var supportedModes: IntentModes { .foreground }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }
    @concurrent func perform() async throws -> some IntentResult {
        try Task.checkCancellation()
        guard pthread_main_np() == 0, dw_siri_show_check(1) == 1 else { throw CheckFailure.missing }
        return .result()
    }
}

@available(macOS 27.3, *)
@AppIntent(.tool)
struct ShowDeploymentStatusIntent: AppIntent {
    static let title: LocalizedStringResource = "Show Deployment Status"
    static let description = IntentDescription("Show the last deployment status displayed in the current installer window without retrying the installation.")
    static var supportedModes: IntentModes { .foreground }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }
    @concurrent func perform() async throws -> some IntentResult {
        try Task.checkCancellation()
        guard pthread_main_np() == 0, dw_siri_show_check(2) == 1 else { throw CheckFailure.missing }
        return .result()
    }
}
#endif
