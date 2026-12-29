

#region WinEvent Helpers

$script:EventLogAuditSuccessKeyword = '9007199254740992' #0x0020000000000000
$script:EventLogAuditFailureKeyword = '4503599627370496' #0x0010000000000000

function ConvertTo-WinEventInt64Fields {
    param([Parameter(Mandatory)]$Item)

    if ($null -ne $Item.RecordId) {
        try { $Item.RecordId = [int64]$Item.RecordId } catch {}
    }
    if ($null -ne $Item.MaximumSizeInBytes) {
        try { $Item.MaximumSizeInBytes = [int64]$Item.MaximumSizeInBytes } catch {}
    }
    if ($null -ne $Item.FileSize) {
        try { $Item.FileSize = [int64]$Item.FileSize } catch {}
    }
    if ($null -ne $Item.RecordCount) {
        try { $Item.RecordCount = [int64]$Item.RecordCount } catch {}
    }

    return $Item
}

function Send-WinEventOperation {
    <#
    .SYNOPSIS
        Sends a Windows Event Log query to the broker and returns the result.
    #>
    param(
        [Parameter(Mandatory)][string]$Mode,
        [Parameter(Mandatory)][string]$Source,
        [hashtable]$Params = @{}
    )

    $requestId = [guid]::NewGuid().ToString()
    $request = @{
        type       = 'win_event_query'
        mode       = $Mode
        source     = $Source
        request_id = $requestId
        params     = $Params
    }
    $json = $request | ConvertTo-Json -Depth 4 -Compress
    $result = @(Send-BrokerParsed -JsonPayload $json -DataField 'data')
    if ($result.Count -eq 0) { return @() }
    foreach ($item in $result) {
        ConvertTo-WinEventInt64Fields $item | Out-Null
    }
    return $result
}

function ConvertTo-WinEventKeywordString {
    param($Keyword)

    if ($null -eq $Keyword) { return $null }

    switch ([string]$Keyword) {
        'AuditSuccess' { return $script:EventLogAuditSuccessKeyword }
        'SuccessAudit' { return $script:EventLogAuditSuccessKeyword }
        'AuditFailure' { return $script:EventLogAuditFailureKeyword }
        'FailureAudit' { return $script:EventLogAuditFailureKeyword }
    }

    try { return [string]([uint64]$Keyword) } catch { return [string]$Keyword }
}

function ConvertTo-FilterHashtableDict {
    <#
    .SYNOPSIS
        Converts a PowerShell FilterHashtable to a serializable dictionary
        for the broker. Handles DateTime and array values.
    #>
    param([hashtable]$Hashtable)

    $dict = @{}
    foreach ($key in $Hashtable.Keys) {
        $val = $Hashtable[$key]
        if ($val -is [datetime]) {
            # Convert to ISO 8601 for the broker.
            $dict[$key] = $val.ToUniversalTime().ToString('o')
        }
        elseif ($key -eq 'Keywords') {
            if ($val -is [array]) {
                $dict[$key] = @($val | ForEach-Object { ConvertTo-WinEventKeywordString $_ })
            }
            else {
                $dict[$key] = ConvertTo-WinEventKeywordString $val
            }
        }
        elseif ($val -is [array]) {
            $dict[$key] = @($val)
        }
        elseif ($val -is [hashtable]) {
            # SuppressHashFilter is itself a hashtable.
            $dict[$key] = ConvertTo-FilterHashtableDict $val
        }
        else {
            $dict[$key] = $val
        }
    }
    return $dict
}

function ConvertTo-EventLogEntryTypeBrokerFilter {
    param([string[]]$EntryType)

    $levels = @()
    $keywords = @()
    foreach ($type in $EntryType) {
        switch ($type) {
            'Error' { $levels += 2 }
            'Warning' { $levels += 3 }
            'Information' { $levels += 4 }
            'SuccessAudit' { $keywords += $script:EventLogAuditSuccessKeyword }
            'FailureAudit' { $keywords += $script:EventLogAuditFailureKeyword }
        }
    }

    $filter = @{}
    if ($levels.Count -gt 0 -and $keywords.Count -eq 0) {
        $filter['Level'] = $levels
    }
    elseif ($keywords.Count -gt 0 -and $levels.Count -eq 0) {
        $filter['Keywords'] = $keywords
    }
    return $filter
}

function ConvertTo-EventLogXPathOrCondition {
    param([string[]]$Conditions)

    $validConditions = @($Conditions | Where-Object { -not [string]::IsNullOrEmpty($_) })
    if ($validConditions.Count -eq 0) { return $null }
    if ($validConditions.Count -eq 1) { return $validConditions[0] }
    return '(' + ($validConditions -join ' or ') + ')'
}

function ConvertTo-EventLogNumericXPathCondition {
    param(
        [Parameter(Mandatory)][string]$PropertyName,
        [array]$Values
    )

    $conditions = @($Values | ForEach-Object { "$PropertyName=$([int64]$_)" })
    return ConvertTo-EventLogXPathOrCondition $conditions
}

function ConvertTo-EventLogEntryTypeXPathCondition {
    param([string[]]$EntryType)

    $conditions = @()
    foreach ($type in $EntryType) {
        switch ($type) {
            'Error' { $conditions += 'Level=2' }
            'Warning' { $conditions += 'Level=3' }
            'Information' { $conditions += 'Level=4' }
            'SuccessAudit' { $conditions += "band(Keywords,$script:EventLogAuditSuccessKeyword)" }
            'FailureAudit' { $conditions += "band(Keywords,$script:EventLogAuditFailureKeyword)" }
        }
    }
    return ConvertTo-EventLogXPathOrCondition $conditions
}

function ConvertTo-EventLogTimeXPathCondition {
    param(
        [Parameter(Mandatory)][string]$Operator,
        [Parameter(Mandatory)][datetime]$Time
    )

    $timestamp = $Time.ToUniversalTime().ToString('o')
    return "TimeCreated[@SystemTime$Operator'$timestamp']"
}

function Test-EventLogProviderNameSafeForXPath {
    param([string]$ProviderName)

    return ($ProviderName.Length -le 256 -and $ProviderName -match '^[A-Za-z0-9_. -]+$')
}

function ConvertTo-EventLogXPathFilter {
    param([string[]]$Conditions)

    $validConditions = @($Conditions | Where-Object { -not [string]::IsNullOrEmpty($_) })
    if ($validConditions.Count -eq 0) { return $null }
    return '*[System[' + ($validConditions -join ' and ') + ']]'
}

function Get-EventLogKeywords {
    param($Event)

    if ($null -eq $Event.Keywords) { return $null }
    try { return [uint64]$Event.Keywords } catch { return $null }
}

function ConvertTo-EventLogAuditEntryTypeName {
    param($Event)

    $keywords = Get-EventLogKeywords $Event
    if ($null -eq $keywords) { return $null }

    if (($keywords -band [uint64]$script:EventLogAuditFailureKeyword) -ne 0) {
        return 'FailureAudit'
    }
    if (($keywords -band [uint64]$script:EventLogAuditSuccessKeyword) -ne 0) {
        return 'SuccessAudit'
    }
    return $null
}

function Get-EventLogRecordId {
    param($Event)

    if ($null -ne $Event.RecordId) { return $Event.RecordId }
    if ($Event.Xml -and $Event.Xml -match '<EventRecordID>([^<]+)</EventRecordID>') {
        return [int64]$Matches[1]
    }
    return 0
}

function ConvertTo-EventLogEntryTypeName {
    param($Event)

    $auditEntryType = ConvertTo-EventLogAuditEntryTypeName $Event
    if ($auditEntryType) { return $auditEntryType }

    if ($Event.LevelDisplayName) {
        switch ($Event.LevelDisplayName) {
            'Critical' { return 'Error' }
            'Error' { return 'Error' }
            'Warning' { return 'Warning' }
            default { return 'Information' }
        }
    }

    switch ($Event.Level) {
        1 { return 'Error' }
        2 { return 'Error' }
        3 { return 'Warning' }
        default { return 'Information' }
    }
}

function ConvertTo-EventLogObject {
    param(
        [Parameter(Mandatory)]$Event,
        [switch]$AsBaseObject
    )

    if ($AsBaseObject) {
        return $Event
    }

    $eventId = if ($null -ne $Event.Id) { $Event.Id } elseif ($null -ne $Event.EventID) { $Event.EventID } else { 0 }
    $recordId = Get-EventLogRecordId $Event
    $entryType = ConvertTo-EventLogEntryTypeName $Event
    $time = if ($Event.TimeCreated) { $Event.TimeCreated } else { $null }
    $source = if ($Event.ProviderName) { $Event.ProviderName } elseif ($Event.Source) { $Event.Source } else { '' }

    return ConvertTo-PsObject ([ordered]@{
        EventID            = $eventId
        MachineName        = $Event.MachineName
        Data               = @()
        Index              = $recordId
        Category           = '(0)'
        CategoryNumber     = 0
        EntryType          = $entryType
        Message            = $Event.Message
        Source             = $source
        ReplacementStrings = @()
        InstanceId         = [int64]$eventId
        TimeGenerated      = $time
        TimeWritten        = $time
        UserName           = $Event.UserName
        Site               = $null
        Container          = $null
    })
}

function ConvertTo-EventLogMetadataObject {
    param([Parameter(Mandatory)]$Log)

    $maximumKilobytes = 0
    if ($null -ne $Log.MaximumSizeInBytes) {
        $maximumKilobytes = [int64]([double]$Log.MaximumSizeInBytes / 1KB)
    }

    $overflowAction = if ($Log.LogMode -eq 'Retain') { 'DoNotOverwrite' } else { 'OverwriteAsNeeded' }

    return ConvertTo-PsObject ([ordered]@{
        MaxKilobytes         = $maximumKilobytes
        MaximumKilobytes     = $maximumKilobytes
        MinimumRetentionDays = 0
        OverflowAction       = $overflowAction
        Entries              = if ($null -ne $Log.RecordCount) { [int64]$Log.RecordCount } else { 0 }
        Log                  = $Log.LogName
        LogDisplayName       = $Log.LogName
        Source               = $Log.ProviderNames
        MachineName          = $env:COMPUTERNAME
    })
}

function Test-EventLogPostFilter {
    param(
        [Parameter(Mandatory)]$Event,
        [int64[]]$InstanceId,
        [int[]]$Index,
        [string[]]$EntryType,
        [string[]]$Source,
        [string]$Message,
        [datetime]$After,
        [datetime]$Before,
        [string[]]$UserName
    )

    if ($null -ne $InstanceId -and $InstanceId.Count -gt 0) {
        $eventId = if ($null -ne $Event.Id) { [int64]$Event.Id } elseif ($null -ne $Event.EventID) { [int64]$Event.EventID } else { 0 }
        if ($InstanceId -notcontains $eventId) { return $false }
    }

    if ($Index) {
        $recordId = [int](Get-EventLogRecordId $Event)
        if ($Index -notcontains $recordId) { return $false }
    }

    if ($EntryType) {
        $actualEntryType = ConvertTo-EventLogEntryTypeName $Event
        $matchedEntryType = $false
        foreach ($type in $EntryType) {
            if ($actualEntryType -eq $type) { $matchedEntryType = $true }
        }
        if (-not $matchedEntryType) { return $false }
    }

    if ($Source) {
        $actualSource = if ($Event.ProviderName) { $Event.ProviderName } elseif ($Event.Source) { $Event.Source } else { '' }
        $matchedSource = $false
        foreach ($pattern in $Source) {
            if ($actualSource -like $pattern) { $matchedSource = $true }
        }
        if (-not $matchedSource) { return $false }
    }

    if ($Message -and ([string]$Event.Message) -notlike $Message) { return $false }

    if ($PSBoundParameters.Keys -contains 'After' -and $Event.TimeCreated) {
        if ([datetime]$Event.TimeCreated -le $After) { return $false }
    }

    if ($PSBoundParameters.Keys -contains 'Before' -and $Event.TimeCreated) {
        if ([datetime]$Event.TimeCreated -ge $Before) { return $false }
    }

    if ($UserName) {
        if (-not $Event.UserName) { return $false }
        $matchedUser = $false
        foreach ($pattern in $UserName) {
            if ($Event.UserName -like $pattern) { $matchedUser = $true }
        }
        if (-not $matchedUser) { return $false }
    }

    return $true
}

#endregion

#region WinEvent Proxy

function Get-EventLog {
    <#
    .SYNOPSIS
        Broker-mediated replacement for Get-EventLog using the WinEvent broker.
    #>
    [CmdletBinding(DefaultParameterSetName = 'LogName')]
    param(
        [Parameter(Position = 0, Mandatory, ParameterSetName = 'LogName')]
        [Alias('LN')]
        [string]$LogName,

        [Parameter(Position = 1, ParameterSetName = 'LogName')]
        [int64[]]$InstanceId,

        [Parameter(ParameterSetName = 'LogName')]
        [Parameter(ParameterSetName = 'List')]
        [string[]]$ComputerName,

        [Parameter(ParameterSetName = 'LogName')]
        [int]$Newest,

        [Parameter(ParameterSetName = 'LogName')]
        [datetime]$After,

        [Parameter(ParameterSetName = 'LogName')]
        [datetime]$Before,

        [Parameter(ParameterSetName = 'LogName')]
        [string[]]$UserName,

        [Parameter(ParameterSetName = 'LogName')]
        [int[]]$Index,

        [Parameter(ParameterSetName = 'LogName')]
        [ValidateSet('Error', 'Information', 'FailureAudit', 'SuccessAudit', 'Warning')]
        [Alias('ET')]
        [string[]]$EntryType,

        [Parameter(ParameterSetName = 'LogName')]
        [Alias('ABO')]
        [string[]]$Source,

        [Parameter(ParameterSetName = 'LogName')]
        [Alias('MSG')]
        [string]$Message,

        [Parameter(ParameterSetName = 'LogName')]
        [switch]$AsBaseObject,

        [Parameter(ParameterSetName = 'List')]
        [switch]$List,

        [Parameter(ParameterSetName = 'List')]
        [switch]$AsString
    )

    if ($PSCmdlet.ParameterSetName -eq 'List') {
        $logs = @(Send-WinEventOperation -Mode 'list_log' -Source '*')
        $classicLogs = @($logs | Where-Object { $_.LogName -and ($_.IsClassicLog -eq $true -or $_.LogName -in @('Application', 'System', 'Windows PowerShell')) })
        if ($AsString) { return @($classicLogs | ForEach-Object { $_.LogName }) }
        return @($classicLogs | ForEach-Object { ConvertTo-EventLogMetadataObject $_ })
    }

    $candidateLogs = @($LogName)
    if ($LogName -match '[*?]') {
        $candidateLogs = @(Send-WinEventOperation -Mode 'list_log' -Source $LogName |
            Where-Object { $_.LogName -and ($_.IsClassicLog -eq $true -or $_.LogName -in @('Application', 'System', 'Windows PowerShell')) } |
            ForEach-Object { $_.LogName })
        if ($candidateLogs.Count -gt $script:MaxEventLogWildcardCandidateLogs) {
            throw "Get-EventLog -LogName '$LogName' matched $($candidateLogs.Count) classic logs; narrow the wildcard to at most $script:MaxEventLogWildcardCandidateLogs logs."
        }
    }

    $filterableInstanceIds = @()
    if ($null -ne $InstanceId) {
        $filterableInstanceIds = @($InstanceId | Where-Object { $_ -ge 0 -and $_ -le [int]::MaxValue } | ForEach-Object { [int64]$_ })
        if ($filterableInstanceIds.Count -eq 0) { return @() }
    }

    $allResults = @(foreach ($log in $candidateLogs) {
        $params = @{}
        if ($PSBoundParameters.Keys -contains 'Newest') { $params['max_events'] = $Newest }

        $filterHashtable = @{ LogName = $log }
        if ($filterableInstanceIds.Count -gt 0) {
            $filterHashtable['Id'] = @($filterableInstanceIds | ForEach-Object { [int]$_ })
        }
        $entryTypeFilter = ConvertTo-EventLogEntryTypeBrokerFilter $EntryType
        foreach ($key in $entryTypeFilter.Keys) {
            $filterHashtable[$key] = $entryTypeFilter[$key]
        }
        if ($PSBoundParameters.Keys -contains 'After') { $filterHashtable['StartTime'] = $After }
        if ($PSBoundParameters.Keys -contains 'Before') { $filterHashtable['EndTime'] = $Before }
        if ($Source -and $Source.Count -eq 1 -and $Source[0] -notmatch '[*?]') {
            $filterHashtable['ProviderName'] = $Source[0]
        }

        $useXPathFilter = ($Index -or ($EntryType -and $entryTypeFilter.Keys.Count -eq 0))
        if ($useXPathFilter) {
            $xpathConditions = @()
            if ($filterableInstanceIds.Count -gt 0) {
                $xpathConditions += ConvertTo-EventLogNumericXPathCondition -PropertyName 'EventID' -Values $filterableInstanceIds
            }
            if ($Index) {
                $xpathConditions += ConvertTo-EventLogNumericXPathCondition -PropertyName 'EventRecordID' -Values $Index
            }
            if ($EntryType) {
                $xpathConditions += ConvertTo-EventLogEntryTypeXPathCondition $EntryType
            }
            if ($PSBoundParameters.Keys -contains 'After') {
                $xpathConditions += ConvertTo-EventLogTimeXPathCondition -Operator '>=' -Time $After
            }
            if ($PSBoundParameters.Keys -contains 'Before') {
                $xpathConditions += ConvertTo-EventLogTimeXPathCondition -Operator '<=' -Time $Before
            }
            if ($Source -and $Source.Count -eq 1 -and $Source[0] -notmatch '[*?]' -and (Test-EventLogProviderNameSafeForXPath $Source[0])) {
                $xpathConditions += "Provider[@Name='$($Source[0])']"
            }

            $filterXPath = ConvertTo-EventLogXPathFilter $xpathConditions
            if ($filterXPath) { $params['filter_xpath'] = $filterXPath }
        }
        elseif ($filterHashtable.Keys.Count -gt 1) {
            $params['filter_hashtable'] = ConvertTo-FilterHashtableDict $filterHashtable
        }

        $events = @(Send-WinEventOperation -Mode 'log_name' -Source $log -Params $params)
        foreach ($event in $events) {
            $postFilterParams = @{
                Event      = $event
                InstanceId = $filterableInstanceIds
                Index      = $Index
                EntryType  = $EntryType
                Source     = $Source
                Message    = $Message
                UserName   = $UserName
            }
            if ($PSBoundParameters.Keys -contains 'After') { $postFilterParams['After'] = $After }
            if ($PSBoundParameters.Keys -contains 'Before') { $postFilterParams['Before'] = $Before }

            if (Test-EventLogPostFilter @postFilterParams) {
                ConvertTo-EventLogObject -Event $event -AsBaseObject:$AsBaseObject
            }
        }
    })

    if ($PSBoundParameters.Keys -contains 'Newest' -and $allResults.Count -gt $Newest) {
        return @($allResults | Select-Object -First $Newest)
    }
    return $allResults
}

function Get-WinEvent {
    <#
    .SYNOPSIS
        Broker-mediated proxy for Get-WinEvent. Routes Windows Event Log
        queries through the broker to the browser process.
    .DESCRIPTION
        Supports all major parameter sets of the native Get-WinEvent:
        - GetLogSet: Query events from a named log (default).
        - ListLogSet: List event log metadata.
        - ListProviderSet: List event log providers.
        - GetProviderSet: Query events from a provider.
        - FileSet: Query events from .evtx/.etl/.evt files.
        - HashQuerySet: Query events using a filter hashtable.
        - FilterXmlSet: Query events using a structured XML query.
    #>
    [CmdletBinding(DefaultParameterSetName = 'GetLogSet')]
    param(
        # GetLogSet: log name(s) to query events from.
        [Parameter(Position = 0, ParameterSetName = 'GetLogSet')]
        [string[]]$LogName,

        # ListLogSet: log name pattern to list metadata for.
        [Parameter(Mandatory, ParameterSetName = 'ListLogSet')]
        [string[]]$ListLog,

        # ListProviderSet: provider name pattern to list.
        [Parameter(Mandatory, ParameterSetName = 'ListProviderSet')]
        [string[]]$ListProvider,

        # GetProviderSet: provider name(s) to query events from.
        [Parameter(Mandatory, ParameterSetName = 'GetProviderSet')]
        [string[]]$ProviderName,

        # FileSet: path(s) to .evtx/.etl/.evt log files.
        [Parameter(Mandatory, ParameterSetName = 'FileSet')]
        [Alias('PSPath')]
        [string[]]$Path,

        # HashQuerySet: filter hashtable(s).
        [Parameter(Mandatory, ParameterSetName = 'HashQuerySet')]
        [hashtable[]]$FilterHashtable,

        # FilterXmlSet: structured XML query string.
        [Parameter(Mandatory, ParameterSetName = 'FilterXmlSet')]
        [string]$FilterXml,

        # Common parameters across event-retrieving parameter sets.
        [Parameter(ParameterSetName = 'GetLogSet')]
        [Parameter(ParameterSetName = 'GetProviderSet')]
        [Parameter(ParameterSetName = 'FileSet')]
        [Parameter(ParameterSetName = 'HashQuerySet')]
        [Parameter(ParameterSetName = 'FilterXmlSet')]
        [int64]$MaxEvents,

        [Parameter(ParameterSetName = 'GetLogSet')]
        [Parameter(ParameterSetName = 'GetProviderSet')]
        [Parameter(ParameterSetName = 'FileSet')]
        [string]$FilterXPath,

        [Parameter(ParameterSetName = 'GetLogSet')]
        [Parameter(ParameterSetName = 'GetProviderSet')]
        [Parameter(ParameterSetName = 'FileSet')]
        [Parameter(ParameterSetName = 'HashQuerySet')]
        [Parameter(ParameterSetName = 'FilterXmlSet')]
        [switch]$Oldest,

        [Parameter(ParameterSetName = 'GetLogSet')]
        [Parameter(ParameterSetName = 'GetProviderSet')]
        [Parameter(ParameterSetName = 'HashQuerySet')]
        [Parameter(ParameterSetName = 'FilterXmlSet')]
        [switch]$Force,

        # ComputerName accepted but ignored (always local broker).
        [string]$ComputerName,

        # Credential accepted but ignored.
        [System.Management.Automation.PSCredential]$Credential
    )

    switch ($PSCmdlet.ParameterSetName) {
        'ListLogSet' {
            $allResults = @()
            foreach ($pattern in $ListLog) {
                $allResults += @(Send-WinEventOperation -Mode 'list_log' -Source $pattern)
            }
            return $allResults
        }

        'ListProviderSet' {
            $allResults = @()
            foreach ($pattern in $ListProvider) {
                $allResults += @(Send-WinEventOperation -Mode 'list_provider' -Source $pattern)
            }
            return $allResults
        }

        'GetLogSet' {
            $sources = if ($LogName) { $LogName } else { @('Application', 'System') }
            $allResults = @()
            foreach ($log in $sources) {
                $params = @{}
                if ($PSBoundParameters.Keys -contains 'MaxEvents') { $params['max_events'] = $MaxEvents }
                if ($FilterXPath) { $params['filter_xpath'] = $FilterXPath }
                if ($Oldest) { $params['oldest'] = $true }
                $allResults += @(Send-WinEventOperation -Mode 'log_name' -Source $log -Params $params)
            }
            return $allResults
        }

        'GetProviderSet' {
            $allResults = @()
            foreach ($provider in $ProviderName) {
                $params = @{}
                if ($PSBoundParameters.Keys -contains 'MaxEvents') { $params['max_events'] = $MaxEvents }
                if ($FilterXPath) { $params['filter_xpath'] = $FilterXPath }
                if ($Oldest) { $params['oldest'] = $true }
                $allResults += @(Send-WinEventOperation -Mode 'provider_name' -Source $provider -Params $params)
            }
            return $allResults
        }

        'FileSet' {
            $allResults = @()
            foreach ($filePath in $Path) {
                $params = @{}
                if ($PSBoundParameters.Keys -contains 'MaxEvents') { $params['max_events'] = $MaxEvents }
                if ($FilterXPath) { $params['filter_xpath'] = $FilterXPath }
                if ($Oldest) { $params['oldest'] = $true }
                $allResults += @(Send-WinEventOperation -Mode 'file_path' -Source $filePath -Params $params)
            }
            return $allResults
        }

        'FilterXmlSet' {
            # Extract the log path from the XML to use as the source parameter.
            # The real Get-WinEvent parses the XML <Query Path="..."> or
            # <Select Path="..."> attribute. We use a simple regex extraction;
            # the broker handles the actual XML routing via EvtQuery.
            $source = 'Application'
            if ($FilterXml -match 'Path\s*=\s*[''"]([^''"]+)[''"]') {
                $source = $Matches[1]
            }

            $params = @{}
            if ($PSBoundParameters.Keys -contains 'MaxEvents') { $params['max_events'] = $MaxEvents }
            if ($Oldest) { $params['oldest'] = $true }
            $params['filter_xml'] = $FilterXml

            return @(Send-WinEventOperation -Mode 'log_name' -Source $source -Params $params)
        }

        'HashQuerySet' {
            $allResults = @()
            foreach ($ht in $FilterHashtable) {
                # Determine mode and source based on hashtable keys.
                $mode = 'log_name'
                $source = ''
                if ($ht.ContainsKey('LogName')) {
                    $source = $ht['LogName']
                }
                elseif ($ht.ContainsKey('Path')) {
                    $mode = 'file_path'
                    $source = $ht['Path']
                }
                elseif ($ht.ContainsKey('ProviderName')) {
                    $mode = 'provider_name'
                    $source = $ht['ProviderName']
                }

                if ([string]::IsNullOrEmpty($source)) {
                    $source = 'Application'
                }

                $params = @{}
                if ($PSBoundParameters.Keys -contains 'MaxEvents') { $params['max_events'] = $MaxEvents }
                if ($Oldest) { $params['oldest'] = $true }
                $params['filter_hashtable'] = ConvertTo-FilterHashtableDict $ht

                $allResults += @(Send-WinEventOperation -Mode $mode -Source $source -Params $params)
            }
            return $allResults
        }
    }
}

#endregion
