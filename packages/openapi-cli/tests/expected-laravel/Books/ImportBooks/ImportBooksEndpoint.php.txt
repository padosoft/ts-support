<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\ImportBooks;

use Padosoft\OpenApi\Definition\Agent;
use Padosoft\OpenApi\Definition\Deprecation;
use Padosoft\OpenApi\Definition\Endpoint;
use Padosoft\OpenApi\Definition\EndpointDefinition;
use Padosoft\OpenApi\Definition\IdempotencyMode;
use Padosoft\OpenApi\Identity\ActorKind;
use Padosoft\OpenApi\Tests\Fixtures\Generated\LibraryApi;

final class ImportBooksEndpoint implements EndpointDefinition
{
    public static function define(): Endpoint
    {
        return new Endpoint(
            api: LibraryApi::class,
            id: 'books.import',
            method: 'POST',
            path: '/books/imports',
            handler: ImportBooksHandler::class,
            input: ImportBooksInput::class,
            agent: Agent::write('Import books from {/body/url}'),
            scopes: ['books:write'],
            actors: [ActorKind::Person, ActorKind::Service, ActorKind::Agent],
            bodySchema: 'books.import.body.json',
            bodyRequired: true,
            responses: [202 => 'Operation.json'],
            proposalSchema: 'Proposal.json',
            idempotency: IdempotencyMode::Required,
            deprecation: new Deprecation(since: '2026-06-01', sunset: '2027-06-01', replacement: 'books.create', reason: 'Add books one by one.'),
        );
    }
}
